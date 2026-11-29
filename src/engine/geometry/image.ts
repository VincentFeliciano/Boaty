// Pictures into solids: a lithophane or relief (brightness becomes thickness) as a closed,
// watertight mesh; or a logo's outlines, traced from its dark (or opaque) pixels, to extrude.

import { marchingSquares, type Pt } from './text.ts'

/** A picture as grey (0 black .. 1 white, transparency shown as white) and opacity (0..1). */
export interface Raster {
  w: number
  h: number
  gray: Float32Array
  alpha: Float32Array
}

export function rasterFromRGBA(rgba: ArrayLike<number>, w: number, h: number): Raster {
  const gray = new Float32Array(w * h)
  const alpha = new Float32Array(w * h)
  for (let i = 0; i < w * h; i++) {
    const a = rgba[i * 4 + 3]! / 255
    const y = (0.2126 * rgba[i * 4]! + 0.7152 * rgba[i * 4 + 1]! + 0.0722 * rgba[i * 4 + 2]!) / 255
    alpha[i] = a
    gray[i] = y * a + (1 - a)
  }
  return { w, h, gray, alpha }
}

/** Area-averaged resize. */
export function resample(r: Raster, nw: number, nh: number): Raster {
  if (nw === r.w && nh === r.h) return r
  const gray = new Float32Array(nw * nh)
  const alpha = new Float32Array(nw * nh)
  const sx = r.w / nw
  const sy = r.h / nh
  for (let y = 0; y < nh; y++) {
    const y0 = Math.floor(y * sy)
    const y1 = Math.max(y0 + 1, Math.min(r.h, Math.floor((y + 1) * sy)))
    for (let x = 0; x < nw; x++) {
      const x0 = Math.floor(x * sx)
      const x1 = Math.max(x0 + 1, Math.min(r.w, Math.floor((x + 1) * sx)))
      let g = 0
      let a = 0
      for (let yy = y0; yy < y1; yy++)
        for (let xx = x0; xx < x1; xx++) {
          g += r.gray[yy * r.w + xx]!
          a += r.alpha[yy * r.w + xx]!
        }
      const n = (y1 - y0) * (x1 - x0)
      gray[y * nw + x] = g / n
      alpha[y * nw + x] = a / n
    }
  }
  return { w: nw, h: nh, gray, alpha }
}

export interface ReliefOptions {
  /** 'lithophane': dark is thick (light shines through the thin parts). 'relief': bright stands high. */
  mode: 'lithophane' | 'relief'
  widthMm: number
  /** Thinnest and thickest (mm). */
  minMm: number
  maxMm: number
  /** A solid frame around it (mm, 0 = none), at full thickness. */
  border: number
  /** Distance between height samples (mm). */
  step?: number
  /** Most samples along the long side. */
  maxSamples?: number
}

/** Grid size for a picture at a width: samples across and down, and the spacing (mm). */
export function reliefGrid(w: number, h: number, o: Pick<ReliefOptions, 'widthMm' | 'step' | 'maxSamples' | 'border'>) {
  const heightMm = (o.widthMm * h) / w
  const step = Math.max(o.step ?? 0.2, Math.max(o.widthMm, heightMm) / (o.maxSamples ?? 600))
  const nx = Math.max(2, Math.round(o.widthMm / step) + 1)
  const ny = Math.max(2, Math.round(heightMm / step) + 1)
  const b = Math.max(0, Math.round((o.border || 0) / step))
  return { nx, ny, step: o.widthMm / (nx - 1), b }
}

/**
 * The picture as a closed solid lying flat on the plate (z = 0), centred on the origin: the top
 * follows the brightness, the bottom is flat, and walls close the sides.
 */
export function reliefSolid(src: Raster, o: ReliefOptions): Float32Array {
  const { nx, ny, step, b } = reliefGrid(src.w, src.h, o)
  const r = resample(src, nx, ny)
  const lo = Math.max(0.2, Math.min(o.minMm, o.maxMm))
  const hi = Math.max(lo + 0.05, o.maxMm)
  // Heights on a grid with the frame around it.
  const W = nx + 2 * b
  const H = ny + 2 * b
  const z = new Float32Array(W * H)
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const x = i - b
      const y = j - b
      if (x < 0 || y < 0 || x >= nx || y >= ny) {
        z[j * W + i] = o.mode === 'lithophane' ? hi : lo
        continue
      }
      const g = r.gray[y * nx + x]!
      z[j * W + i] = o.mode === 'lithophane' ? lo + (1 - g) * (hi - lo) : lo + g * (hi - lo)
    }
  const x0 = (-(W - 1) * step) / 2
  const y0 = ((H - 1) * step) / 2
  // Row j = 0 is the picture's top, which is +y.
  const X = (i: number) => x0 + i * step
  const Y = (j: number) => y0 - j * step
  const out = new Float32Array((2 * (W - 1) * (H - 1) + 3 * 2 * (W - 1 + H - 1)) * 9)
  let n = 0
  const put = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number) => {
    out[n++] = ax
    out[n++] = ay
    out[n++] = az
    out[n++] = bx
    out[n++] = by
    out[n++] = bz
    out[n++] = cx
    out[n++] = cy
    out[n++] = cz
  }
  // Top: two triangles per cell, counter-clockwise seen from above.
  for (let j = 0; j < H - 1; j++)
    for (let i = 0; i < W - 1; i++) {
      // D (i, j+1) is lower-left, C (i+1, j+1) lower-right, B (i+1, j) upper-right, A (i, j) upper-left.
      const a = z[j * W + i]!, bq = z[j * W + i + 1]!, c = z[(j + 1) * W + i + 1]!, d = z[(j + 1) * W + i]!
      put(X(i), Y(j + 1), d, X(i + 1), Y(j + 1), c, X(i + 1), Y(j), bq)
      put(X(i), Y(j + 1), d, X(i + 1), Y(j), bq, X(i), Y(j), a)
    }
  // The rim, counter-clockwise seen from above: along the bottom edge, up the right, back along the top, down the left.
  const rim: [number, number][] = []
  for (let i = 0; i < W - 1; i++) rim.push([i, H - 1])
  for (let j = H - 1; j > 0; j--) rim.push([W - 1, j])
  for (let i = W - 1; i > 0; i--) rim.push([i, 0])
  for (let j = 0; j < H - 1; j++) rim.push([0, j])
  for (let k = 0; k < rim.length; k++) {
    const [i0, j0] = rim[k]!
    const [i1, j1] = rim[(k + 1) % rim.length]!
    const ax = X(i0), ay = Y(j0), az = z[j0 * W + i0]!
    const bx = X(i1), by = Y(j1), bz = z[j1 * W + i1]!
    // Wall (outward), then the bottom as a fan from the middle (facing down).
    put(ax, ay, 0, bx, by, 0, bx, by, bz)
    put(ax, ay, 0, bx, by, bz, ax, ay, az)
    put(0, 0, 0, bx, by, 0, ax, ay, 0)
  }
  return out.subarray(0, n)
}

export interface TraceOptions {
  /** Height of the whole picture (mm). */
  heightMm: number
  /** Where inside starts (0..1 of darkness, or opacity). */
  threshold?: number
  /** Trace the light parts instead of the dark (or the clear instead of the opaque). */
  invert?: boolean
  /** Use opacity instead of darkness; by default, when the picture has transparent areas. */
  useAlpha?: boolean
}

/** Whether a picture has see-through areas worth tracing by (a logo on a clear background). */
export function hasTransparency(r: Raster) {
  let clear = 0
  for (let i = 0; i < r.alpha.length; i++) if (r.alpha[i]! < 0.5) clear++
  return clear > r.alpha.length * 0.01
}

/** The picture's shapes as closed outlines in mm, centred on the origin, y up. */
export function imageOutlines(src: Raster, o: TraceOptions): Pt[][] {
  // Enough pixels for smooth curves, few enough to trace quickly.
  const k = Math.min(1, 900 / Math.max(src.w, src.h))
  const r = k < 1 ? resample(src, Math.max(2, Math.round(src.w * k)), Math.max(2, Math.round(src.h * k))) : src
  const byAlpha = o.useAlpha ?? hasTransparency(r)
  const t = Math.round((o.threshold ?? 0.5) * 255)
  const at = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= r.w || y >= r.h) return 0
    const i = y * r.w + x
    const v = byAlpha ? r.alpha[i]! : 1 - r.gray[i]!
    return Math.round((o.invert ? 1 - v : v) * 255)
  }
  const loops = marchingSquares(at, r.w, r.h, Math.max(1, Math.min(254, t)))
  const s = o.heightMm / r.h
  const out: Pt[][] = []
  for (const loop of loops) {
    // Specks of a few pixels are noise.
    let area = 0
    for (let i = 0; i < loop.length; i++) {
      const [ax, ay] = loop[i]!
      const [bx, by] = loop[(i + 1) % loop.length]!
      area += ax * by - bx * ay
    }
    if (Math.abs(area) / 2 < 3) continue
    out.push(loop.map(([x, y]) => [(x - r.w / 2) * s, (r.h / 2 - y) * s] as Pt))
  }
  return out
}
