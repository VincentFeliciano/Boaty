// Flashforge .gx ("xgcode 1.0"): a 58-byte header, an 80×60 BMP preview, then the G-code as text.
// Older Flashforge printers (Adventurer 3 / 4, Finder, Guider, Creator, Dreamer, Inventor) read these;
// the Klipper-based Adventurer 5M series and AD5X take plain .gcode.
// Layout as reverse-engineered by the community (Slic3r issue #4869, the xgcode crate). Little-endian.

const MAGIC = 'xgcode 1.0\n'
const HEADER = 58
export const GX_THUMB_W = 80
export const GX_THUMB_H = 60
const BMP_HEADER = 54
const BMP_SIZE = BMP_HEADER + GX_THUMB_W * GX_THUMB_H * 3

/**
 * Flashforge models that want .gx files (their names as OrcaSlicer's printer_model has them).
 * In OrcaSlicer's own profiles these are exactly the Flashforge printers with Marlin-style
 * firmware (gcode_flavor marlin): Adventurer 3 Series, Adventurer 4 Series, Artemis, Guider 2s.
 * Older ones without an OrcaSlicer profile (Finder, Creator, Dreamer, Inventor) are named too.
 * The Klipper ones (Adventurer 5M / 5M Pro, AD5X, Adventurer A5, Creator 5 / 5 Pro, Guider 3 Ultra,
 * Guider4 / 4 Pro) take plain .gcode. `flavor` is the slice's gcode_flavor when known.
 */
export function wantsGx(printerModel: string | null | undefined, flavor?: string | null): boolean {
  if (!isFlashforge(printerModel)) return false
  if (takesPlainGcode(printerModel) || flavor === 'klipper') return false
  return flavor === 'marlin' || /Adventurer [34]|Artemis|Finder|Guider|Creator|Dreamer|Inventor/i.test(printerModel!)
}

export const isFlashforge = (printerModel: string | null | undefined) => !!printerModel && /flash\s*forge/i.test(printerModel)

/** Newer Flashforge models (Klipper-based) that take plain .gcode. */
export const takesPlainGcode = (printerModel: string | null | undefined) =>
  !!printerModel && /\b(5M|AD5M|AD5X|Adventurer 5|Adventurer A5|Creator 5|Guider 3|Guider ?4|G4)\b/i.test(printerModel)

/** The slice's gcode_flavor from OrcaSlicer's settings block. */
export const gcodeFlavorOf = (text: string) => /^; gcode_flavor = ([^\r\n]+)/m.exec(text)?.[1]?.trim() ?? null

/**
 * Why this slice can't go to a Flashforge, or null if it can: G-code sliced for another printer
 * has that printer's start code and bed coordinates (the Artemis bed is centred on 0,0, most
 * others start at 0,0), so it would print in the wrong place or not start at all.
 */
export function flashforgeMismatch(printerModel: string | null | undefined): string | null {
  if (isFlashforge(printerModel)) return null
  const what = printerModel ? `the ${printerModel}` : 'another printer'
  return `This slice was made for ${what}, so it won't print correctly on a Flashforge. In Slice, choose your Flashforge printer (for example "Flashforge Artemis 0.4 Nozzle"), slice again, then save or send.`
}

/**
 * An 80×60 top view of what the G-code prints, for the printer's screen: extrusion moves drawn
 * in grey, brighter higher up, on black (as FlashPrint's previews look).
 */
export function gcodePreview(text: string): Uint8Array {
  const grey = new Uint8Array(GX_THUMB_W * GX_THUMB_H)
  // Pass 1 finds the printed area; pass 2 draws it.
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = 0
  const walk = (draw: ((x0: number, y0: number, x1: number, y1: number, z: number) => void) | null) => {
    let x = 0, y = 0, z = 0, e = 0
    let relXY = false, relE = false
    let at = 0
    while (at < text.length) {
      let end = text.indexOf('\n', at)
      if (end < 0) end = text.length
      const c0 = text.charCodeAt(at)
      // Only G0/G1/G90/G91/G92 and M82/M83 matter; comments and everything else are skipped fast.
      if (c0 === 71 /* G */ || c0 === 77 /* M */) {
        const semi = text.indexOf(';', at)
        const line = text.slice(at, semi >= 0 && semi < end ? semi : end)
        const cmd = /^([GM]\d+)/.exec(line)?.[1]
        if (cmd === 'G90') relXY = relE = false
        else if (cmd === 'G91') relXY = relE = true
        else if (cmd === 'M82') relE = false
        else if (cmd === 'M83') relE = true
        else if (cmd === 'G92') {
          const ev = /E(-?[\d.]+)/.exec(line)
          if (ev) e = Number(ev[1])
        } else if (cmd === 'G0' || cmd === 'G1') {
          let nx = x, ny = y, ne = e
          let extrude = false
          for (const m of line.matchAll(/([XYZE])(-?[\d.]+)/g)) {
            const v = Number(m[2])
            if (!Number.isFinite(v)) continue
            if (m[1] === 'X') nx = relXY ? x + v : v
            else if (m[1] === 'Y') ny = relXY ? y + v : v
            else if (m[1] === 'Z') z = relXY ? z + v : v
            else {
              ne = relE ? e + v : v
              extrude = ne > e + 1e-6
            }
          }
          if (extrude && (nx !== x || ny !== y)) {
            if (draw) draw(x, y, nx, ny, z)
            else {
              minX = Math.min(minX, x, nx); maxX = Math.max(maxX, x, nx)
              minY = Math.min(minY, y, ny); maxY = Math.max(maxY, y, ny)
              maxZ = Math.max(maxZ, z)
            }
          }
          x = nx; y = ny; e = ne
        }
      }
      at = end + 1
    }
  }
  walk(null)
  if (!(maxX > minX) || !(maxY > minY)) return grey
  // Fit the printed area with a small margin, keeping its proportions.
  const margin = 4
  const scale = Math.min((GX_THUMB_W - 2 * margin) / (maxX - minX), (GX_THUMB_H - 2 * margin) / (maxY - minY))
  const ox = (GX_THUMB_W - (maxX - minX) * scale) / 2
  const oy = (GX_THUMB_H - (maxY - minY) * scale) / 2
  const px = (vx: number) => ox + (vx - minX) * scale
  const py = (vy: number) => GX_THUMB_H - (oy + (vy - minY) * scale) // Y up on the bed, down in the image
  walk((x0, y0, x1, y1, z) => {
    const shade = Math.round(90 + 165 * (maxZ > 0 ? z / maxZ : 1))
    const ax = px(x0), ay = py(y0), bx = px(x1), by = py(y1)
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay))))
    for (let i = 0; i <= steps; i++) {
      const cx = Math.floor(ax + ((bx - ax) * i) / steps)
      const cy = Math.floor(ay + ((by - ay) * i) / steps)
      if (cx < 0 || cy < 0 || cx >= GX_THUMB_W || cy >= GX_THUMB_H) continue
      const k = cy * GX_THUMB_W + cx
      if (grey[k]! < shade) grey[k] = shade
    }
  })
  return grey
}

export interface GxInfo {
  printSeconds: number
  filamentMm: number
  layerHeightMm: number
  shells: number
  speedMmS: number
  bedTemp: number
  nozzleTemp: number
}

/** The first non-zero temperature a heating command sets, or 0. */
function firstHeat(text: string, re: RegExp): number {
  for (const m of text.matchAll(re)) {
    const n = Number(m[1])
    if (n > 0) return n
  }
  return 0
}

/** Header numbers from OrcaSlicer's G-code comments and start code. */
export function gxInfoFromGcode(text: string): GxInfo {
  const val = (key: string) => {
    const m = new RegExp(`^; ${key} = ([^\\r\\n]*)`, 'm').exec(text)
    const n = m ? parseFloat(m[1]!.split(',')[0]!) : NaN
    return Number.isFinite(n) ? n : 0
  }
  const time = /^; estimated printing time \(normal mode\) = ([^\r\n]+)/m.exec(text)?.[1] ?? /^; total estimated time: ([^;\r\n]+)/m.exec(text)?.[1] ?? ''
  let seconds = 0
  for (const m of time.matchAll(/(\d+(?:\.\d+)?)\s*([dhms])/g)) seconds += Number(m[1]) * { d: 86400, h: 3600, m: 60, s: 1 }[m[2] as 'd' | 'h' | 'm' | 's']
  return {
    printSeconds: Math.round(seconds),
    filamentMm: val('filament used \\[mm\\]'),
    layerHeightMm: val('layer_height'),
    shells: val('wall_loops'),
    speedMmS: val('sparse_infill_speed') || val('outer_wall_speed'),
    // What the start code actually heats to (the plate type picks among several bed settings).
    bedTemp: firstHeat(text, /^M1(?:40|90) [^;\r\n]*?S(\d+)/gm) || val('hot_plate_temp') || val('bed_temperature'),
    nozzleTemp: firstHeat(text, /^M10[49] [^;\r\n]*?S(\d+)/gm) || val('nozzle_temperature_initial_layer') || val('nozzle_temperature'),
  }
}

/**
 * The preview: a complete 24-bit BMP, 80×60, rows bottom-up. `grey` is 80×60 brightness values,
 * top row first; without it the preview is plain black.
 */
export function gxThumbnail(grey?: Uint8Array): Uint8Array {
  const out = new Uint8Array(BMP_SIZE)
  const v = new DataView(out.buffer)
  out[0] = 0x42 // B
  out[1] = 0x4d // M
  v.setUint32(2, BMP_SIZE, true)
  v.setUint32(10, BMP_HEADER, true) // pixel data offset
  v.setUint32(14, 40, true) // BITMAPINFOHEADER
  v.setInt32(18, GX_THUMB_W, true)
  v.setInt32(22, GX_THUMB_H, true) // positive: bottom-up rows
  v.setUint16(26, 1, true) // planes
  v.setUint16(28, 24, true) // bits per pixel
  v.setUint32(30, 0, true) // no compression
  v.setUint32(34, GX_THUMB_W * GX_THUMB_H * 3, true)
  v.setInt32(38, 0x1274, true) // ~120 dpi, as FlashPrint writes
  v.setInt32(42, 0x1274, true)
  for (let y = 0; y < GX_THUMB_H; y++) {
    const src = GX_THUMB_H - 1 - y
    for (let x = 0; x < GX_THUMB_W; x++) {
      const g = grey ? grey[src * GX_THUMB_W + x]! : 0
      const o = BMP_HEADER + (y * GX_THUMB_W + x) * 3
      out[o] = out[o + 1] = out[o + 2] = g
    }
  }
  return out
}

/** Wraps G-code in a .gx file. */
export function toGx(gcode: Uint8Array, info: GxInfo, grey?: Uint8Array): Uint8Array {
  const thumb = gxThumbnail(grey)
  const gcodeAt = HEADER + thumb.length
  const out = new Uint8Array(gcodeAt + gcode.length)
  const v = new DataView(out.buffer)
  out.set(new TextEncoder().encode(MAGIC), 0) // then zero padding to 16 bytes
  v.setUint32(0x10, HEADER, true)
  v.setUint32(0x14, gcodeAt, true)
  v.setUint32(0x18, gcodeAt, true)
  const u32 = (n: number) => Math.max(0, Math.min(0xffffffff, Math.round(n)))
  const u16 = (n: number) => Math.max(0, Math.min(0xffff, Math.round(n)))
  v.setUint32(0x1c, u32(info.printSeconds), true)
  v.setUint32(0x20, u32(info.filamentMm), true) // right (only) extruder
  v.setUint32(0x24, 0, true) // left extruder
  v.setUint16(0x28, 0x0b, true) // single extruder
  v.setUint16(0x2a, u16(info.layerHeightMm * 1000), true)
  v.setUint16(0x2c, 0, true)
  v.setUint16(0x2e, u16(info.shells), true)
  v.setUint16(0x30, u16(info.speedMmS), true)
  v.setUint16(0x32, u16(info.bedTemp), true)
  v.setUint16(0x34, u16(info.nozzleTemp), true)
  v.setUint16(0x36, 0, true) // left extruder temperature
  v.setUint16(0x38, 0, true)
  out.set(thumb, HEADER)
  out.set(gcode, gcodeAt)
  return out
}

/** The printer_model OrcaSlicer recorded in the G-code. */
export const printerModelOf = (text: string) => /^; printer_model = ([^\r\n]+)/m.exec(text)?.[1]?.trim() ?? null
