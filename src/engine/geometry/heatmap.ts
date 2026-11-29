// Heatmaps painted over a model: how steeply each face overhangs, or how thick the wall behind it
// is. Pure functions over world-space triangle soup, so tests and a worker can run them.

import { TriBVH } from './bvh.ts'

export type HeatKind = 'overhang' | 'thickness'

export interface HeatResult {
  /** Triangles to draw (world space) and a colour per vertex. */
  positions: Float32Array
  colors: Float32Array
  /** Per drawn triangle: degrees of overhang, or wall thickness in mm (Infinity when open behind). */
  values: Float32Array
  /** The share of the surface (by area, 0..100) that is a problem: overhang past the limit, or wall thinner than it. */
  problemPct: number
  /** Worst value found: steepest overhang (degrees) or thinnest wall (mm). */
  worst: number
}

/** Colour stops (0..1 → RGB 0..1), from good to bad. */
const RAMP: [number, [number, number, number]][] = [
  [0, [0.16, 0.45, 1]],
  [0.35, [0.1, 0.85, 0.75]],
  [0.6, [0.95, 0.9, 0.2]],
  [0.8, [1, 0.55, 0.1]],
  [1, [1, 0.12, 0.12]],
]
export const HEAT_RAMP_CSS = `linear-gradient(90deg, ${RAMP.map(([t, c]) => `rgb(${c.map((x) => Math.round(x * 255)).join(' ')}) ${t * 100}%`).join(', ')})`

/** A colour for `t` in 0 (fine) .. 1 (bad). */
export function rampColor(t: number): [number, number, number] {
  const x = Math.max(0, Math.min(1, t))
  for (let i = 1; i < RAMP.length; i++) {
    const [b, cb] = RAMP[i]!
    if (x <= b) {
      const [a, ca] = RAMP[i - 1]!
      const f = (x - a) / (b - a || 1)
      return [ca[0] + (cb[0] - ca[0]) * f, ca[1] + (cb[1] - ca[1]) * f, ca[2] + (cb[2] - ca[2]) * f]
    }
  }
  return RAMP[RAMP.length - 1]![1]
}

function normal(p: Float32Array, o: number) {
  const ux = p[o + 3]! - p[o]!, uy = p[o + 4]! - p[o + 1]!, uz = p[o + 5]! - p[o + 2]!
  const vx = p[o + 6]! - p[o]!, vy = p[o + 7]! - p[o + 1]!, vz = p[o + 8]! - p[o + 2]!
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
  const len = Math.hypot(nx, ny, nz)
  return { nx: nx / len, ny: ny / len, nz: nz / len, area: len / 2, ok: len > 1e-12 }
}

class Collect {
  pos: number[] = []
  col: number[] = []
  val: number[] = []
  add(p: Float32Array, o: number, value: number, t: number) {
    const [r, g, b] = rampColor(t)
    for (let k = 0; k < 9; k++) this.pos.push(p[o + k]!)
    for (let k = 0; k < 3; k++) this.col.push(r, g, b)
    this.val.push(value)
  }
}

/**
 * Faces that hang over thin air, coloured by how far past vertical they lean: from `from` degrees
 * (blue) to flat ceilings (red). Faces lying on the plate don't count.
 */
export function overhangHeat(p: Float32Array, limit = 45, from = 20): HeatResult {
  const n = Math.floor(p.length / 9)
  let minZ = Infinity
  for (let i = 2; i < p.length; i += 3) minZ = Math.min(minZ, p[i]!)
  const out = new Collect()
  let total = 0
  let bad = 0
  let worst = 0
  for (let t = 0; t < n; t++) {
    const o = t * 9
    const f = normal(p, o)
    if (!f.ok) continue
    total += f.area
    if (f.nz >= 0) continue
    // On the plate: printed straight onto it.
    if (Math.max(p[o + 2]!, p[o + 5]!, p[o + 8]!) - minZ < 0.05) continue
    // 0° = a vertical wall, 90° = a flat ceiling.
    const deg = (Math.asin(Math.min(1, -f.nz)) * 180) / Math.PI
    if (deg < from) continue
    if (deg > limit) bad += f.area
    worst = Math.max(worst, deg)
    out.add(p, o, deg, (deg - from) / (90 - from))
  }
  return { positions: new Float32Array(out.pos), colors: new Float32Array(out.col), values: new Float32Array(out.val), problemPct: total ? (bad / total) * 100 : 0, worst }
}

/**
 * Wall thickness behind every face, by a ray straight inward to the opposite wall: red at 0 mm up
 * to blue at `scale` mm and beyond. `minWall` is what counts as too thin. Faces are sampled on very
 * large meshes (every k-th face), so the colours stay quick to work out.
 */
export function thicknessHeat(p: Float32Array, minWall: number, scale = Math.max(3, minWall * 5), maxFaces = 600_000, bvh = new TriBVH(p)): HeatResult {
  const n = Math.floor(p.length / 9)
  const stride = Math.max(1, Math.ceil(n / maxFaces))
  const out = new Collect()
  let total = 0
  let thin = 0
  let worst = Infinity
  // Far enough to find the other side of any part on a plate.
  const reach = 2000
  for (let t = 0; t < n; t += stride) {
    const o = t * 9
    const f = normal(p, o)
    if (!f.ok) continue
    const cx = (p[o]! + p[o + 3]! + p[o + 6]!) / 3
    const cy = (p[o + 1]! + p[o + 4]! + p[o + 7]!) / 3
    const cz = (p[o + 2]! + p[o + 5]! + p[o + 8]!) / 3
    const hit = bvh.raycast(cx - f.nx * 1e-4, cy - f.ny * 1e-4, cz - f.nz * 1e-4, -f.nx, -f.ny, -f.nz, reach, t)
    let d = Infinity
    if (hit) {
      // Only an opposite wall (facing back towards us) is the other side of this wall.
      const q = normal(p, hit.tri * 9)
      if (q.ok && q.nx * f.nx + q.ny * f.ny + q.nz * f.nz < -0.3) d = hit.t
    }
    total += f.area
    if (d < minWall) thin += f.area
    if (d < worst) worst = d
    out.add(p, o, d, Number.isFinite(d) ? 1 - Math.min(1, d / scale) : 0)
  }
  return { positions: new Float32Array(out.pos), colors: new Float32Array(out.col), values: new Float32Array(out.val), problemPct: total ? (thin / total) * 100 : 0, worst: Number.isFinite(worst) ? worst : 0 }
}
