// Anycubic Photon Workshop files (.pwmx, .pwma, .pwmb, .pm3, .pm5 and friends): the Photon Mono
// and M3 / M5 families. Layout as documented by the open-source UVtools project (AnycubicFile):
// a file mark with section addresses, then HEADER, PREVIEW, a grey table, LAYERDEF, EXTRA,
// MACHINE (and SOFTWARE + MODEL from version 517), then each layer's image. Little-endian.
// Layer images use PW0 coding: 16 grey levels, runs packed into nibbles.

import { decodeLayer, type HeaderInfo } from './goo.ts'
import { layerMotion, perLayer, type ResinFormat } from './printers.ts'

/** File version each extension is written with (the newest its printers accept, up to 517). */
export const ANYCUBIC_VERSION: Partial<Record<ResinFormat, 516 | 517>> = {
  pwmx: 516,
  pwma: 516,
  pwmo: 516,
  pwms: 516,
  pm3: 516,
  pm3m: 516,
  pwmb: 517,
  pmx2: 517,
  pm3r: 517,
  pm3n: 517,
  pm5: 517,
}
export const isAnycubic = (f: ResinFormat) => f in ANYCUBIC_VERSION

class Out {
  buf: Uint8Array
  view: DataView
  len = 0
  constructor(size = 1 << 16) {
    this.buf = new Uint8Array(size)
    this.view = new DataView(this.buf.buffer)
  }
  private room(n: number) {
    if (this.len + n <= this.buf.length) return
    let size = this.buf.length * 2
    while (size < this.len + n) size *= 2
    const next = new Uint8Array(size)
    next.set(this.buf.subarray(0, this.len))
    this.buf = next
    this.view = new DataView(next.buffer)
  }
  u8(v: number) {
    this.room(1)
    this.buf[this.len++] = v & 0xff
  }
  u16(v: number) {
    this.room(2)
    this.view.setUint16(this.len, v, true)
    this.len += 2
  }
  u32(v: number) {
    this.room(4)
    this.view.setUint32(this.len, v >>> 0, true)
    this.len += 4
  }
  f32(v: number) {
    this.room(4)
    this.view.setFloat32(this.len, Math.round(v * 1000) / 1000, true)
    this.len += 4
  }
  /** A fixed-length, zero-padded ASCII string. */
  str(s: string, n: number) {
    this.room(n)
    for (let i = 0; i < n; i++) this.buf[this.len + i] = i < s.length && i < n - 1 ? s.charCodeAt(i) & 0x7f : 0
    this.len += n
  }
  bytes(a: Uint8Array) {
    this.room(a.length)
    this.buf.set(a, this.len)
    this.len += a.length
  }
  result() {
    return this.buf.slice(0, this.len)
  }
}

/** PW0 run-length coding: grey in the high nibble; black and white runs up to 4095, greys up to 15. */
export class Pw0Encoder {
  private out = new Out()
  private color = -1
  private length = 0
  /** Pixels that aren't black. */
  lit = 0

  run(length: number, value: number) {
    if (length <= 0) return
    const c = value >> 4
    if (c) this.lit += length
    if (c === this.color) {
      this.length += length
      return
    }
    this.flush()
    this.color = c
    this.length = length
  }

  private flush() {
    const c = this.color
    let n = this.length
    const max = c === 0 || c === 15 ? 0xfff : 0xf
    while (n > 0) {
      const k = Math.min(n, max)
      if (max === 0xfff) {
        this.out.u8((c << 4) | (k >> 8))
        this.out.u8(k & 0xff)
      } else this.out.u8((c << 4) | k)
      n -= k
    }
    this.length = 0
  }

  finish() {
    this.flush()
    return this.out.result()
  }
}

/** Calls `run(length, grey)` for each run of a PW0 layer image. */
export function decodePw0(data: Uint8Array, run: (length: number, value: number) => void) {
  let i = 0
  while (i < data.length) {
    const b = data[i++]!
    const code = b >> 4
    if (code === 0 || code === 15) {
      const n = ((b & 0x0f) << 8) | (data[i++] ?? 0)
      run(n, code === 15 ? 255 : 0)
    } else run(b & 0x0f, code * 17)
  }
}

/** The 224 × 168 preview as RGB565, cut from the middle of the square RGBA preview. */
function preview(rgba: Uint8ClampedArray | undefined, size: number, w: number, h: number, out: Out) {
  const scale = size / w
  const top = (size - h * scale) / 2
  for (let y = 0; y < h; y++) {
    const sy = Math.min(size - 1, Math.floor(top + y * scale))
    for (let x = 0; x < w; x++) {
      if (!rgba) {
        out.u16(0)
        continue
      }
      const i = (sy * size + Math.min(size - 1, Math.floor(x * scale))) * 4
      out.u16(((rgba[i]! >> 3) << 11) | ((rgba[i + 1]! >> 2) << 5) | (rgba[i + 2]! >> 3))
    }
  }
}

export interface AnycubicLayer {
  /** Layer thickness (mm). */
  height: number
  exposure: number
  /** Lift speed of this layer (mm/min). */
  liftSpeed?: number
  bottom: boolean
  image: Uint8Array
  lit: number
}

const PREVIEW_W = 224
const PREVIEW_H = 168

/** The finished file in pieces: everything before the layer images, then one image per layer. */
export function buildAnycubic(h: HeaderInfo, layers: AnycubicLayer[], format: ResinFormat): Uint8Array[] {
  const version = ANYCUBIC_VERSION[format] ?? 516
  const { printer: p, settings: s } = h
  const mps = (v: number) => v / 60 // mm/min → mm/s
  const mb = layerMotion(s, true)
  const mn = layerMotion(s, false)
  const markSize = version >= 517 ? 56 : 52
  const pixelUm = Math.max(p.sizeX / p.resX, p.sizeY / p.resY) * 1000
  const aa = s.antialias ? Math.min(16, Math.max(1, s.aaLevel > 1 ? s.aaLevel : 16)) : 1

  const o = new Out()
  o.len = markSize
  // HEADER
  const headerAt = o.len
  o.str('HEADER', 12)
  o.u32(version >= 517 ? 92 : 84)
  o.f32(pixelUm)
  o.f32(s.layerHeight)
  o.f32(s.exposure)
  o.f32(s.lightOff)
  o.f32(s.bottomExposure)
  o.f32(s.bottomLayers)
  o.f32(mn.lift1 + mn.lift2)
  o.f32(mps(mn.speed1))
  o.f32(mps(mn.retractSpeed1))
  o.f32(h.volumeMm3 / 1000)
  o.u32(aa)
  o.u32(p.resX)
  o.u32(p.resY)
  o.f32(h.weightG)
  o.f32(0) // price
  o.str('$', 4)
  o.u32(perLayer(s) ? 1 : 0) // 0: header settings apply to every layer (bottom layers by count)
  o.u32(Math.round(h.printSeconds))
  o.u32(Math.max(0, Math.round(s.transitionLayers || 0)))
  o.u32(s.transitionLayers ? 1 : 0) // transition type
  o.u32(1) // advanced mode: use the two-stage motion below
  if (version >= 517) {
    o.u16(aa > 1 ? 1 : 0) // grey
    o.u16(0) // blur level
    o.u32(0) // resin type
  }
  // PREVIEW
  const previewAt = o.len
  o.str('PREVIEW', 12)
  o.u32(28 + PREVIEW_W * PREVIEW_H * 2)
  o.u32(PREVIEW_W)
  o.str('x', 4)
  o.u32(PREVIEW_H)
  preview(h.bigPreview, 290, PREVIEW_W, PREVIEW_H, o)
  // Grey levels the printer uses for anti-aliased pixels
  const greyAt = o.len
  o.u32(0)
  o.u32(16)
  for (let i = 0; i < 16; i++) o.u8(Math.min(255, Math.floor(((i + 1) * 255) / aa)))
  o.u32(0)
  // LAYERDEF is filled in once the image addresses are known.
  const layerDefAt = o.len
  const layerDefSize = 16 + 4 + 32 * layers.length
  o.len += layerDefSize
  // EXTRA: two-stage lift and retract (its length field really is 24, as Photon Workshop writes it).
  const extraAt = o.len
  o.str('EXTRA', 12)
  o.u32(24)
  for (const m of [mb, mn]) {
    o.u32(2)
    o.f32(m.lift1)
    o.f32(mps(m.speed1))
    o.f32(mps(m.retractSpeed2 || m.retractSpeed1))
    o.f32(m.lift2)
    o.f32(mps(m.speed2 || m.speed1))
    o.f32(mps(m.retractSpeed1))
  }
  // MACHINE
  const machineAt = o.len
  o.str('MACHINE', 12)
  o.u32(156)
  o.str(p.name.slice(0, 95), 96)
  o.str('pw0img', 16)
  o.u32(16)
  o.u32(version >= 517 ? 7 : 1)
  o.f32(p.sizeX)
  o.f32(p.sizeY)
  o.f32(p.sizeZ)
  o.u32(version)
  o.u32(6506241)
  let softwareAt = 0
  let modelAt = 0
  if (version >= 517) {
    softwareAt = o.len
    o.str('Boaty', 32)
    o.u32(164)
    o.str(h.softwareVersion.slice(0, 31), 32)
    o.str('win-x64', 64)
    o.str('3.3-CoreProfile', 32)
    modelAt = o.len
    o.str('MODEL', 12)
    o.u32(48)
    // The print's extent on the plate is not tracked here: the whole plate, centred.
    o.f32(-p.sizeX / 2)
    o.f32(-p.sizeY / 2)
    o.f32(0)
    o.f32(p.sizeX / 2)
    o.f32(p.sizeY / 2)
    o.f32(layers.length * s.layerHeight)
    o.u32(0)
    o.f32(0)
  }
  const imageAt = o.len

  // Layer table, now that each image's address is known.
  let at = imageAt
  const end = o.len
  o.len = layerDefAt
  o.str('LAYERDEF', 12)
  o.u32(4 + 32 * layers.length)
  o.u32(layers.length)
  for (const l of layers) {
    const m = l.bottom ? mb : mn
    o.u32(at)
    o.u32(l.image.length)
    o.f32(m.lift1 + m.lift2)
    o.f32(mps(l.liftSpeed ?? m.speed1))
    o.f32(l.exposure)
    o.f32(l.height)
    o.u32(l.lit)
    o.u32(0)
    at += l.image.length
    if (at > 0xffffffff) throw new Error('The print is too large for an Anycubic file.')
  }
  o.len = end

  // File mark
  const mark = new Out(markSize)
  mark.str('ANYCUBIC', 12)
  mark.u32(version)
  mark.u32(version >= 517 ? 9 : 8)
  mark.u32(headerAt)
  mark.u32(softwareAt)
  mark.u32(previewAt)
  mark.u32(greyAt)
  mark.u32(layerDefAt)
  mark.u32(extraAt)
  mark.u32(machineAt)
  mark.u32(imageAt)
  if (version >= 517) mark.u32(modelAt)
  const head = o.result()
  head.set(mark.result(), 0)
  if (head.length !== imageAt) throw new Error(`Anycubic header is ${head.length} bytes, expected ${imageAt}`)
  return [head, ...layers.map((l) => l.image)]
}

/** Converts Boaty's sliced .goo pieces (header, layer records, ending) into an Anycubic file. */
export function gooToAnycubic(gooParts: Uint8Array[], h: HeaderInfo, format: ResinFormat): Uint8Array[] {
  const layers: AnycubicLayer[] = []
  let prevZ = 0
  for (let i = 1; i < gooParts.length - 1; i++) {
    const rec = gooParts[i]!
    const view = new DataView(rec.buffer, rec.byteOffset, rec.byteLength)
    const len = view.getUint32(66)
    const enc = new Pw0Encoder()
    decodeLayer(rec.subarray(71, 71 + len - 2), (n, v) => enc.run(n, v))
    const z = view.getFloat32(6)
    layers.push({ height: Math.max(0.001, Math.round((z - prevZ) * 1e4) / 1e4), exposure: view.getFloat32(10), liftSpeed: view.getFloat32(34), bottom: i - 1 < h.settings.bottomLayers, image: enc.finish(), lit: enc.lit })
    prevZ = z
  }
  return buildAnycubic(h, layers, format)
}

/** Reads an Anycubic file back (for tests): the numbers that matter and each layer's image. */
export function readAnycubic(file: Uint8Array) {
  const v = new DataView(file.buffer, file.byteOffset, file.byteLength)
  const text = (at: number, n: number) => String.fromCharCode(...file.subarray(at, at + n)).replace(/\0.*$/s, '')
  const version = v.getUint32(12, true)
  const headerAt = v.getUint32(20, true)
  const previewAt = v.getUint32(28, true)
  const layerDefAt = v.getUint32(36, true)
  const machineAt = version >= 516 ? v.getUint32(44, true) : 0
  const imageAt = v.getUint32(version >= 516 ? 48 : 44, true)
  const count = v.getUint32(layerDefAt + 16, true)
  const layers: { address: number; size: number; exposure: number; height: number; lit: number; image: Uint8Array }[] = []
  for (let i = 0; i < count; i++) {
    const o = layerDefAt + 20 + i * 32
    const address = v.getUint32(o, true)
    const size = v.getUint32(o + 4, true)
    layers.push({ address, size, exposure: v.getFloat32(o + 16, true), height: v.getFloat32(o + 20, true), lit: v.getUint32(o + 24, true), image: file.subarray(address, address + size) })
  }
  return {
    mark: text(0, 12),
    version,
    tables: v.getUint32(16, true),
    header: text(headerAt, 12),
    pixelUm: v.getFloat32(headerAt + 16, true),
    layerHeight: v.getFloat32(headerAt + 20, true),
    exposure: v.getFloat32(headerAt + 24, true),
    bottomLayers: v.getFloat32(headerAt + 36, true),
    resX: v.getUint32(headerAt + 60, true),
    resY: v.getUint32(headerAt + 64, true),
    preview: text(previewAt, 12),
    previewSize: [v.getUint32(previewAt + 16, true), v.getUint32(previewAt + 24, true)],
    layerDef: text(layerDefAt, 12),
    machine: machineAt ? text(machineAt, 12) : '',
    imageFormat: machineAt ? text(machineAt + 112, 16) : '',
    imageAt,
    layers,
  }
}
