// Run with: node tests/anycubic.test.mts
import assert from 'node:assert/strict'
import { TorusKnotGeometry } from 'three'
import { ANYCUBIC_VERSION, decodePw0, gooToAnycubic, isAnycubic, Pw0Encoder, readAnycubic } from '../src/engine/resin/anycubic.ts'
import { decodeLayer, readLayers } from '../src/engine/resin/goo.ts'
import { DEFAULT_RESIN, formatOf, RESIN_FORMATS, RESIN_PRINTERS, type ResinFormat, type ResinPrinter } from '../src/engine/resin/printers.ts'
import { sliceResin } from '../src/engine/resin/slice.ts'

let passed = 0
function test(name: string, fn: () => void) {
  fn()
  passed++
  console.log(`ok  ${name}`)
}

const join = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((s, x) => s + x.length, 0))
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}
const pixels = (decode: (run: (n: number, v: number) => void) => void, total: number) => {
  const px = new Uint8Array(total)
  let o = 0
  decode((n, v) => {
    px.fill(v, o, o + n)
    o += n
  })
  assert.equal(o, total, 'runs cover the whole screen')
  return px
}
const runs = (data: Uint8Array) => {
  const out: number[] = []
  decodePw0(data, (n, v) => out.push(n, v))
  return out
}

test('PW0: black and white runs up to 4095 in two bytes, greys up to 15 in one', () => {
  const enc = new Pw0Encoder()
  enc.run(5000, 0)
  enc.run(20, 128)
  enc.run(4095, 255)
  const data = enc.finish()
  // 5000 black = 4095 + 905 (2 × 2 bytes), 20 grey = 15 + 5 (2 × 1 byte), 4095 white (2 bytes).
  assert.equal(data.length, 4 + 2 + 2)
  assert.deepEqual([...data.subarray(0, 2)], [0x0f, 0xff])
  assert.deepEqual(runs(data), [4095, 0, 905, 0, 15, 136, 5, 136, 4095, 255])
  assert.equal(enc.lit, 20 + 4095)
})

test('PW0 keeps 16 grey levels: neighbours in the same level merge', () => {
  const enc = new Pw0Encoder()
  enc.run(3, 0x40)
  enc.run(2, 0x4f)
  enc.run(1, 0x0f)
  assert.deepEqual(runs(enc.finish()), [5, 68, 1, 0])
})

test('a sliced model converts to a .pwmx and every layer reads back the same (to 16 greys)', () => {
  const printer: ResinPrinter = { id: 't', name: 'Test Mono', resX: 400, resY: 200, sizeX: 40, sizeY: 20, sizeZ: 50, format: 'pwmx' }
  const settings = { ...DEFAULT_RESIN, layerHeight: 0.1, bottomLayers: 3, antialias: true, aaLevel: 4 }
  const knot = new TorusKnotGeometry(5, 1.5, 64, 12).toNonIndexed()
  knot.translate(0, 0, 8)
  const out = sliceResin({ positions: new Float32Array(knot.getAttribute('position').array), printer, settings, softwareVersion: 'test' })
  const goo = readLayers(join(out.parts))
  const parts = gooToAnycubic(out.parts, { printer, settings, layers: out.layers, printSeconds: out.printSeconds, volumeMm3: out.volumeMm3, weightG: out.weightG, softwareVersion: 'test', date: new Date(0) }, 'pwmx')
  const file = join(parts)
  const f = readAnycubic(file)
  assert.equal(f.mark, 'ANYCUBIC')
  assert.equal(f.version, 516)
  assert.equal(f.tables, 8)
  assert.equal(f.header, 'HEADER')
  assert.equal(f.preview, 'PREVIEW')
  assert.deepEqual(f.previewSize, [224, 168])
  assert.equal(f.layerDef, 'LAYERDEF')
  assert.equal(f.machine, 'MACHINE')
  assert.equal(f.imageFormat, 'pw0img')
  assert.equal(f.resX, 400)
  assert.equal(f.resY, 200)
  assert.ok(Math.abs(f.pixelUm - 100) < 0.01, `pixel ${f.pixelUm}`)
  assert.ok(Math.abs(f.layerHeight - 0.1) < 1e-6)
  assert.equal(f.bottomLayers, 3)
  assert.equal(f.layers.length, out.layers)
  assert.equal(f.imageAt, parts[0]!.length, 'images start right after the tables')
  const total = printer.resX * printer.resY
  let lit = 0
  let at = f.imageAt
  for (let i = 0; i < f.layers.length; i++) {
    const l = f.layers[i]!
    assert.equal(l.address, at, `layer ${i} address`)
    at += l.size
    assert.ok(Math.abs(l.height - 0.1) < 1e-4, `layer ${i} height ${l.height}`)
    assert.equal(l.exposure, i < 3 ? settings.bottomExposure : settings.exposure)
    const want = pixels((r) => decodeLayer(goo.layers[i]!.image, r), total).map((v) => (v >> 4 === 15 ? 255 : (v >> 4) * 17))
    const got = pixels((r) => decodePw0(l.image, r), total)
    assert.deepEqual(got, want, `layer ${i}`)
    const n = got.reduce((s, v) => s + (v ? 1 : 0), 0)
    assert.equal(l.lit, n, `layer ${i} lit pixel count`)
    lit += n
  }
  assert.equal(at, file.length, 'the last image ends the file')
  assert.ok(lit > 1000, 'the model is actually in the layers')
})

test('version 517 files (.pm5) carry the software and model sections', () => {
  const printer: ResinPrinter = { id: 't', name: 'Test M5', resX: 300, resY: 200, sizeX: 30, sizeY: 20, sizeZ: 50, format: 'pm5' }
  const settings = { ...DEFAULT_RESIN, layerHeight: 0.05 }
  const box = new TorusKnotGeometry(4, 1, 32, 8).toNonIndexed().translate(0, 0, 6)
  const out = sliceResin({ positions: new Float32Array(box.getAttribute('position').array), printer, settings, softwareVersion: 'test' })
  const file = join(gooToAnycubic(out.parts, { printer, settings, layers: out.layers, printSeconds: out.printSeconds, volumeMm3: out.volumeMm3, weightG: out.weightG, softwareVersion: '1.2.3', date: new Date(0) }, 'pm5'))
  const f = readAnycubic(file)
  assert.equal(f.version, 517)
  assert.equal(f.tables, 9)
  const v = new DataView(file.buffer)
  const softwareAt = v.getUint32(24, true)
  const modelAt = v.getUint32(52, true)
  assert.equal(String.fromCharCode(...file.subarray(softwareAt, softwareAt + 5)), 'Boaty')
  assert.equal(v.getUint32(softwareAt + 32, true), 164)
  assert.equal(String.fromCharCode(...file.subarray(modelAt, modelAt + 5)), 'MODEL')
  assert.equal(modelAt + 48, f.imageAt)
  assert.equal(v.getUint32(20, true), 56, 'the header follows a 56-byte file mark')
})

test('Anycubic printers each name a Photon Workshop extension the writer knows', () => {
  const any = RESIN_PRINTERS.filter((p) => isAnycubic(formatOf(p)))
  assert.ok(any.length >= 10)
  for (const p of any) {
    const f = formatOf(p) as ResinFormat
    assert.ok(ANYCUBIC_VERSION[f], p.name)
    assert.equal(RESIN_FORMATS[f].ext, f)
  }
  assert.equal(isAnycubic('goo'), false)
  assert.equal(isAnycubic('ctb'), false)
})

console.log(`${passed} anycubic tests passed`)
