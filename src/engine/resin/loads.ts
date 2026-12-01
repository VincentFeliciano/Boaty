// What pulls on the supports while a model prints: each layer sticks to the film and has to be peeled
// off, and everything printed so far hangs from the plate. The model is stiff next to its supports, so
// the pull spreads over the tips that hold it at that height like over a group of bolts, off-centre
// pulls and sideways tugs included. Estimates, on the safe side: resins and films differ a lot.

/** Pull of a layer leaving the film, a hard one (N per mm²). */
export const PEEL = 0.01
/** Sideways tug as a share of the pull: films peel from one side. */
const ASIDE = 0.15
/** What freshly printed resin holds before it snaps (N per mm²). */
export const TIP_STRENGTH = 12
/** Stiffness of freshly printed resin (N per mm²). */
const STIFF = 600
/** Printed resin, grams per mm³, and gravity. */
const DENSITY = 0.0012
const G = 0.00981
/** Everything is made this much stronger than the estimate. */
export const SAFETY = 2

export interface Slab {
  z: number
  /** Cross-section (mm²) and its middle. */
  area: number
  x: number
  y: number
  /** Weight of the model below (N). */
  weight: number
}

/** Cross-sections of a model, bottom to top. */
export function sections(p: Float32Array): Slab[] {
  let z0 = Infinity, z1 = -Infinity
  for (let i = 2; i < p.length; i += 3) {
    z0 = Math.min(z0, p[i]!)
    z1 = Math.max(z1, p[i]!)
  }
  if (!(z1 > z0)) return []
  const n = Math.max(8, Math.min(160, Math.ceil((z1 - z0) / 0.4)))
  const step = (z1 - z0) / n
  const A = new Float64Array(n), X = new Float64Array(n), Y = new Float64Array(n)
  const seg = [0, 0, 0, 0]
  for (let o = 0; o < p.length; o += 9) {
    const lo = Math.min(p[o + 2]!, p[o + 5]!, p[o + 8]!), hi = Math.max(p[o + 2]!, p[o + 5]!, p[o + 8]!)
    const from = Math.max(0, Math.ceil((lo - z0) / step - 0.5)), to = Math.min(n - 1, Math.floor((hi - z0) / step - 0.5))
    if (from > to) continue
    const nx = (p[o + 4]! - p[o + 1]!) * (p[o + 8]! - p[o + 2]!) - (p[o + 5]! - p[o + 2]!) * (p[o + 7]! - p[o + 1]!)
    const ny = (p[o + 5]! - p[o + 2]!) * (p[o + 6]! - p[o]!) - (p[o + 3]! - p[o]!) * (p[o + 8]! - p[o + 2]!)
    for (let k = from; k <= to; k++) {
      const z = z0 + (k + 0.5) * step
      let m = 0
      for (let e = 0; e < 3 && m < 4; e++) {
        const a = o + e * 3, b = o + ((e + 1) % 3) * 3
        const za = p[a + 2]!, zb = p[b + 2]!
        if (za < z === zb < z) continue
        const t = (z - za) / (zb - za)
        seg[m++] = p[a]! + (p[b]! - p[a]!) * t
        seg[m++] = p[a + 1]! + (p[b + 1]! - p[a + 1]!) * t
      }
      if (m < 4) continue
      let [ax, ay, bx, by] = seg as [number, number, number, number]
      // Anticlockwise around the solid: to the left of the way out.
      if ((bx - ax) * -ny + (by - ay) * nx < 0) [ax, ay, bx, by] = [bx, by, ax, ay]
      const c = ax * by - bx * ay
      A[k]! += c / 2
      X[k]! += ((ax + bx) * c) / 6
      Y[k]! += ((ay + by) * c) / 6
    }
  }
  let volume = 0
  return Array.from({ length: n }, (_, k) => {
    const area = Math.max(0, A[k]!)
    volume += area * step
    return { z: z0 + (k + 0.5) * step, area, x: area > 1e-6 ? X[k]! / A[k]! : 0, y: area > 1e-6 ? Y[k]! / A[k]! : 0, weight: volume * DENSITY * G }
  })
}

export interface HoldTip {
  x: number
  y: number
  z: number
  /** Contact radius (mm). */
  tr: number
}

/** The hardest pull each tip has to take (N), and the height printing when it does. */
export function tipLoads(tips: HoldTip[], slabs: Slab[]): { most: Float64Array; at: Float64Array } {
  const most = new Float64Array(tips.length), at = new Float64Array(tips.length)
  const order = tips.map((_, i) => i).sort((a, b) => tips[a]!.z - tips[b]!.z)
  for (const s of slabs) {
    const on: number[] = []
    for (const i of order) {
      if (tips[i]!.z > s.z) break
      on.push(i)
    }
    if (!on.length || s.area <= 0) continue
    let w = 0, mx = 0, my = 0, mz = 0
    for (const i of on) {
      const t = tips[i]!, a = t.tr * t.tr
      w += a
      mx += t.x * a
      my += t.y * a
      mz += t.z * a
    }
    mx /= w
    my /= w
    mz /= w
    // A lone tip still resists tilting a little.
    let xx = w * 0.5, yy = w * 0.5, xy = 0
    for (const i of on) {
      const t = tips[i]!, a = t.tr * t.tr
      xx += a * (t.x - mx) ** 2
      yy += a * (t.y - my) ** 2
      xy += a * (t.x - mx) * (t.y - my)
    }
    const det = Math.max(1e-9, xx * yy - xy * xy)
    const pull = s.area * PEEL
    const down = pull + s.weight
    const ex = down * (s.x - mx), ey = down * (s.y - my)
    const bx = (yy * ex - xy * ey) / det, by = (xx * ey - xy * ex) / det
    const tug = pull * ASIDE * Math.max(0, s.z - mz)
    for (const i of on) {
      const t = tips[i]!, a = t.tr * t.tr
      const dx = t.x - mx, dy = t.y - my
      // The tug can come from any side: the worst one for this tip.
      const tx = (yy * dx - xy * dy) / det, ty = (xx * dy - xy * dx) / det
      const f = a * (Math.abs(down / w + bx * dx + by * dy) + tug * Math.hypot(tx, ty))
      if (f <= most[i]!) continue
      most[i] = f
      at[i] = s.z
    }
  }
  return { most, at }
}

/** What a tip holds (N). */
export const tipHolds = (tr: number) => Math.PI * tr * tr * TIP_STRENGTH

/** Radius a strand needs so a push of `force` (N) can't buckle it over `length` (mm). */
export const buckleRadius = (force: number, length: number) => ((4 * force * SAFETY * length * length) / (Math.PI ** 3 * STIFF)) ** 0.25
