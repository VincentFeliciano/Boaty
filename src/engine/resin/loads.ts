// What pulls on the supports while a model prints: each layer sticks to the film and has to be peeled
// off, and everything printed so far hangs from the plate. The model is stiff next to its supports, so
// the pull spreads over the tips that hold it at that height like over a group of bolts, off-centre
// pulls and sideways tugs included. Estimates, on the safe side: resins and films differ a lot.
//
// The pull depends on the layer's shape, not only its area. Part of it is the cured resin sticking to
// the film (in step with the area). The rest is suction: as the layer lifts, resin has to flow in from
// the edges to fill the gap (Stefan's squeeze film), so the pressure under the layer drops most far
// from any edge. It solves ∇²φ = −1 inside the outline with φ = 0 on it (for a disc of radius R,
// φ = (R² − r²)/4, and the pull grows with R⁴, as Pan et al. derive), so thin walls and strips suck
// little and solid blobs hard. A hole in a layer is no help: the part closes it off above, so it
// lifts like a sealed cup and is counted as solid (measured: the same area spread into a grid of
// holes pulled up to 1.75× harder). Suction can't pass one atmosphere
// (the resin cavitates first), and a flexing film peels in from the edges well before that.

/** Pull of a layer leaving the film, a hard one, for a 10 mm solid disc (N per mm²). */
export const PEEL = 0.01
/**
 * Share of that pull that is suction; the rest is the layer sticking to the film. Fitted to Pan et
 * al. 2017 (Rapid Prototyping J. 23(2)), solid 314 mm² layers: a disc pulled 6.16 N, a hexagon 5.87,
 * a triangle 5.45 and a star 4.9, which this reproduces to within a few percent.
 */
export const SUCTION = 0.14
/** φ averaged over a 10 mm solid disc (mm²): where the shape makes no difference to the pull. */
const PHI_REF = 25 / 8
/**
 * Most suction anywhere (N per mm²). One atmosphere (0.1) is the hard limit, where the resin
 * cavitates; the film flexes and peels in from the edges long before, so half of that.
 */
const VACUUM = 0.05
/** Largest φ that still adds suction, from VACUUM. */
const PHI_MAX = (VACUUM * PHI_REF) / (PEEL * SUCTION)
/** Most grid cells across the model for the suction (each way), and the finest cell (mm). */
const GRID = 80
const FINEST = 0.25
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
  /** How hard this layer pulls off the film (N), and where that pull is centred; else from the area alone. */
  pull?: number
  px?: number
  py?: number
}

/** A layer's pull off the film (N) for its area alone, as if it were a 10 mm disc. */
export const plainPull = (area: number) => area * PEEL

/** The part of a layer's pull that is sticking, not suction (N): it doesn't ease with a slower lift. */
export const stickPull = (area: number) => area * PEEL * (1 - SUCTION)

/** The pull of a solid round layer of this area (N): ∫φ over a disc is πR⁴/8 = A²/8π (capped). */
export function discPull(area: number) {
  const r = Math.sqrt(Math.max(0, area) / Math.PI)
  // φ = (R² − r²)/4, capped at PHI_MAX: the capped middle is a disc where φ would pass it.
  const rc = Math.sqrt(Math.max(0, r * r - 4 * PHI_MAX))
  const g = (Math.PI / 8) * (r * r - rc * rc) ** 2 + Math.PI * rc * rc * PHI_MAX
  return stickPull(area) + (g / PHI_REF) * PEEL * SUCTION
}

/**
 * Share of a layer's pull that stays however slowly it lifts. Pan et al. measured the pull rising in
 * a straight line with the lift speed, from 0.07–0.26 N at standstill to 1.4–2.4 N at 3 mm/s.
 */
const REST = 0.1

/**
 * How fast a layer may lift (mm/min), or null for the normal speed: slowed just enough that it pulls
 * no harder than a solid disc of `limitArea` mm² would at full speed, but never below `slow`. `pull`
 * is the layer's pull at full speed, from its shape (N).
 */
export function liftSpeedFor(pull: number, limitArea: number, fast: number, slow: number): number | null {
  const limit = discPull(limitArea)
  if (!(pull > limit) || fast <= slow) return null
  const v = (fast * (limit / pull - REST)) / (1 - REST)
  return Math.max(slow, Math.min(fast, Math.round(v)))
}

/**
 * The squeeze-film suction under each layer: its outline drawn on a grid over the whole model, then
 * ∇²φ = −1 solved inside it (over-relaxed sweeps, each layer starting from the one below, which is
 * nearly the same). Returns ∫ min(φ, PHI_MAX) dA (mm⁴) and where it is centred, per layer.
 */
/** The grid the suction is worked out on: cells each way, low corner, cell size and over-relaxation. */
export function suctionGrid(x0: number, y0: number, x1: number, y1: number) {
  const h = Math.max(FINEST, (x1 - x0) / GRID, (y1 - y0) / GRID)
  const nx = Math.max(1, Math.ceil((x1 - x0) / h)) + 2, ny = Math.max(1, Math.ceil((y1 - y0) / h)) + 2
  return { nx, ny, ox: x0 - h, oy: y0 - h, h, omega: 2 / (1 + Math.sin(Math.PI / Math.max(nx, ny))), cap: PHI_MAX }
}
export interface Suck {
  g: number
  cx: number
  cy: number
}
function suctionOf(segs: number[][], x0: number, y0: number, x1: number, y1: number): Suck[] {
  const { nx, ny, ox, oy, h, omega } = suctionGrid(x0, y0, x1, y1)
  const inside = new Uint8Array(nx * ny)
  const phi = new Float64Array(nx * ny)
  const h2 = h * h
  const cross: { x: number; w: number }[] = []
  return segs.map((sg) => {
    // Cells whose middle is inside the outline (anticlockwise around solid: nonzero winding).
    inside.fill(0)
    let count = 0
    for (let j = 0; j < ny; j++) {
      const y = oy + (j + 0.5) * h
      cross.length = 0
      for (let i = 0; i < sg.length; i += 4) {
        const ay = sg[i + 1]!, by = sg[i + 3]!
        if (ay <= y === by <= y) continue
        const ax = sg[i]!, bx = sg[i + 2]!
        cross.push({ x: ax + ((y - ay) / (by - ay)) * (bx - ax), w: by > ay ? 1 : -1 })
      }
      if (cross.length < 2) continue
      cross.sort((a, b) => a.x - b.x)
      let wind = 0, c = 0
      for (let i = 0; i < nx; i++) {
        const x = ox + (i + 0.5) * h
        while (c < cross.length && cross[c]!.x < x) wind += cross[c++]!.w
        if (wind !== 0) {
          inside[j * nx + i] = 1
          count++
        }
      }
    }
    if (!count) {
      phi.fill(0)
      return { g: 0, cx: 0, cy: 0 }
    }
    // Holes closed all round are sealed cups: fill everything the outside can't reach.
    const seen = new Uint8Array(nx * ny)
    const todo: number[] = [0]
    seen[0] = 1
    while (todo.length) {
      const k = todo.pop()!
      const i = k % nx, j = (k - i) / nx
      if (i > 0 && !seen[k - 1] && !inside[k - 1]) (seen[k - 1] = 1), todo.push(k - 1)
      if (i < nx - 1 && !seen[k + 1] && !inside[k + 1]) (seen[k + 1] = 1), todo.push(k + 1)
      if (j > 0 && !seen[k - nx] && !inside[k - nx]) (seen[k - nx] = 1), todo.push(k - nx)
      if (j < ny - 1 && !seen[k + nx] && !inside[k + nx]) (seen[k + nx] = 1), todo.push(k + nx)
    }
    for (let k = 0; k < inside.length; k++) if (!seen[k]) inside[k] = 1
    for (let k = 0; k < phi.length; k++) if (!inside[k]) phi[k] = 0
    // Over-relaxed Gauss–Seidel; the border row and column stay outside, so neighbours always exist.
    for (let it = 0; it < 600; it++) {
      let most = 0, top = 0
      for (let j = 1; j < ny - 1; j++)
        for (let i = 1, k = j * nx + 1; i < nx - 1; i++, k++) {
          if (!inside[k]) continue
          const next = (phi[k - 1]! + phi[k + 1]! + phi[k - nx]! + phi[k + nx]! + h2) / 4
          const d = omega * (next - phi[k]!)
          phi[k] = phi[k]! + d
          if (Math.abs(d) > most) most = Math.abs(d)
          if (phi[k]! > top) top = phi[k]!
        }
      if (most <= Math.max(1e-6, top * 1e-4)) break
    }
    let g = 0, gx = 0, gy = 0
    for (let j = 0; j < ny; j++)
      for (let i = 0, k = j * nx; i < nx; i++, k++) {
        if (!inside[k]) continue
        const f = Math.min(phi[k]!, PHI_MAX) * h2
        g += f
        gx += f * (ox + (i + 0.5) * h)
        gy += f * (oy + (j + 0.5) * h)
      }
    return { g, cx: g > 0 ? gx / g : 0, cy: g > 0 ? gy / g : 0 }
  })
}

/** How a model is cut into slabs: from `z0`, `n` of them, `step` high, and how wide it is. */
export function slabGrid(p: Float32Array) {
  let z0 = Infinity, z1 = -Infinity
  for (let i = 2; i < p.length; i += 3) {
    z0 = Math.min(z0, p[i]!)
    z1 = Math.max(z1, p[i]!)
  }
  if (!(z1 > z0)) return null
  const n = Math.max(8, Math.min(160, Math.ceil((z1 - z0) / 0.4)))
  const step = (z1 - z0) / n
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (let i = 0; i < p.length; i += 3) {
    minX = Math.min(minX, p[i]!)
    maxX = Math.max(maxX, p[i]!)
    minY = Math.min(minY, p[i + 1]!)
    maxY = Math.max(maxY, p[i + 1]!)
  }
  return { z0, n, step, minX, minY, maxX, maxY }
}

/** Cross-sections of a model, bottom to top. */
export function sections(p: Float32Array): Slab[] {
  const grid = slabGrid(p)
  if (!grid) return []
  const { z0, n, step, minX, minY, maxX, maxY } = grid
  const A = new Float64Array(n), X = new Float64Array(n), Y = new Float64Array(n)
  const seg = [0, 0, 0, 0]
  const segs: number[][] = Array.from({ length: n }, () => [])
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
      segs[k]!.push(ax, ay, bx, by)
      const c = ax * by - bx * ay
      A[k]! += c / 2
      X[k]! += ((ax + bx) * c) / 6
      Y[k]! += ((ay + by) * c) / 6
    }
  }
  return slabList(z0, step, A, X, Y, suctionOf(segs, minX, minY, maxX, maxY))
}

/** The slabs, from their areas, first moments and suction. */
export function slabList(z0: number, step: number, A: Float64Array, X: Float64Array, Y: Float64Array, suck: Suck[]): Slab[] {
  const n = A.length
  let volume = 0
  return Array.from({ length: n }, (_, k) => {
    const area = Math.max(0, A[k]!)
    volume += area * step
    const x = area > 1e-6 ? X[k]! / A[k]! : 0, y = area > 1e-6 ? Y[k]! / A[k]! : 0
    // Sticking goes with the area (centred on it); suction with the squeeze film (centred deep inside).
    const stick = area * PEEL * (1 - SUCTION)
    const s = suck[k]!, sucks = s.g > 0 ? ((s.g / PHI_REF) * PEEL * SUCTION) : 0
    const pull = stick + sucks
    return {
      z: z0 + (k + 0.5) * step,
      area,
      x,
      y,
      weight: volume * DENSITY * G,
      pull,
      px: pull > 0 ? (stick * x + sucks * s.cx) / pull : x,
      py: pull > 0 ? (stick * y + sucks * s.cy) / pull : y,
    }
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
    const pull = s.pull ?? plainPull(s.area)
    const down = pull + s.weight
    // The pull acts where it is centred, the weight at the middle of the area.
    const ex = pull * ((s.px ?? s.x) - mx) + s.weight * (s.x - mx), ey = pull * ((s.py ?? s.y) - my) + s.weight * (s.y - my)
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
