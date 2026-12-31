// Rafts for resin prints: the part that holds every support to the plate. Solid, perforated, or an
// open lattice (waffle, cross-hatch, honeycomb, beams), all closed solids the slicer merges.

export type RaftType = 'solid' | 'holes' | 'slime' | 'waffle' | 'cross' | 'honeycomb' | 'beams' | 'pads'

export const RAFT_TYPES: Record<RaftType, { label: string; what: string }> = {
  solid: { label: 'Solid', what: 'One plate with a sloped edge to get a scraper under. Sticks the best, but pulls hardest on the film.' },
  holes: { label: 'Perforated', what: 'A solid plate with round holes: still strong, with less suction and resin.' },
  slime: { label: 'Slime', what: 'A plate full of rounded holes of every size, like a Voronoi web laid flat. Goes with the slime web.' },
  waffle: { label: 'Waffle', what: 'A square grid with a rim. Strong, low suction, easy to pop off. A good everyday choice.' },
  cross: { label: 'Cross-hatch', what: 'A diagonal grid with a rim: stiff against twisting as big prints shrink.' },
  honeycomb: { label: 'Honeycomb', what: 'Hexagon cells with a rim: very stiff for the resin it uses.' },
  beams: { label: 'Beams', what: 'Bars joining each foot to its neighbours. Little resin, and nothing between the feet.' },
  pads: { label: 'Feet only', what: 'A separate disc under each support, no raft. For small parts and the easiest clean-up.' },
}

export interface RaftShape {
  type: RaftType
  thickness: number
  /** How far it reaches past the outermost supports (mm). */
  margin: number
  /** Slope of a solid raft's rim (degrees from vertical), so a scraper gets under it; 0 = straight. */
  slope: number
  /** Width of lattice bars and size of one cell (mm). */
  bar: number
  cell: number
}

import { ShapeUtils, Vector2 } from 'three'

type Pt = [number, number]
type Push = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number) => void

/** Closed prism over a convex polygon (counter-clockwise from above). `cut` turns it inside out, leaving a hole. */
function prism(push: Push, poly: Pt[], z0: number, z1: number, cut = false) {
  const tri: Push = cut ? (ax, ay, az, bx, by, bz, cx, cy, cz) => push(ax, ay, az, cx, cy, cz, bx, by, bz) : push
  const n = poly.length
  const [ox, oy] = poly[0]!
  for (let i = 1; i < n - 1; i++) {
    const [ax, ay] = poly[i]!
    const [bx, by] = poly[i + 1]!
    tri(ox, oy, z1, ax, ay, z1, bx, by, z1)
    tri(ox, oy, z0, bx, by, z0, ax, ay, z0)
  }
  for (let i = 0; i < n; i++) {
    const [ax, ay] = poly[i]!
    const [bx, by] = poly[(i + 1) % n]!
    tri(ax, ay, z0, bx, by, z0, bx, by, z1)
    tri(ax, ay, z0, bx, by, z1, ax, ay, z1)
  }
}

/**
 * Closed plate over a convex polygon (counter-clockwise) with round holes right through it. Real
 * faces with openings, so the 3D view shows the holes as the printer will make them.
 */
function plate(push: Push, poly: Pt[], holes: Pt[][], z0: number, z1: number) {
  if (!holes.length) return prism(push, poly, z0, z1)
  const all = [poly, ...holes].flat()
  const faces = ShapeUtils.triangulateShape(
    poly.map(([x, y]) => new Vector2(x, y)),
    holes.map((h) => h.map(([x, y]) => new Vector2(x, y))),
  )
  for (const [i, j, k] of faces) {
    let a = all[i]!, b = all[j]!
    const c = all[k]!
    if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) < 0) [a, b] = [b, a]
    push(a[0], a[1], z1, b[0], b[1], z1, c[0], c[1], z1)
    push(a[0], a[1], z0, c[0], c[1], z0, b[0], b[1], z0)
  }
  const wall = (ring: Pt[], out: boolean) => {
    for (let i = 0; i < ring.length; i++) {
      let a = ring[i]!, b = ring[(i + 1) % ring.length]!
      if (!out) [a, b] = [b, a]
      push(a[0], a[1], z0, b[0], b[1], z0, b[0], b[1], z1)
      push(a[0], a[1], z0, b[0], b[1], z1, a[0], a[1], z1)
    }
  }
  wall(poly, true)
  for (const h of holes) wall(h, false)
}

const circle = (x: number, y: number, r: number, n = 14): Pt[] =>
  Array.from({ length: n }, (_, i) => [x + Math.cos((i / n) * Math.PI * 2) * r, y + Math.sin((i / n) * Math.PI * 2) * r])

/** Convex hull, counter-clockwise. */
function convex(pts: Pt[]): Pt[] {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const cross = (o: Pt, a: Pt, b: Pt) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const half = (list: Pt[]) => {
    const out: Pt[] = []
    for (const q of list) {
      while (out.length >= 2 && cross(out[out.length - 2]!, out[out.length - 1]!, q) <= 1e-9) out.pop()
      out.push(q)
    }
    return out.slice(0, -1)
  }
  return half(p).concat(half(p.reverse()))
}

/** The hull grown outward by `grow`, with rounded corners. */
export function grownHull(pts: Pt[], grow: number): Pt[] {
  const core = pts.length > 2 ? convex(pts) : pts
  return convex((core.length ? core : pts).flatMap(([x, y]) => circle(x, y, Math.max(0.05, grow), 16)))
}

/** The part of the line a→b inside a convex polygon. */
function clip(a: Pt, b: Pt, poly: Pt[]): [Pt, Pt] | null {
  let t0 = 0
  let t1 = 1
  const dx = b[0] - a[0], dy = b[1] - a[1]
  for (let i = 0; i < poly.length; i++) {
    const [px, py] = poly[i]!
    const [qx, qy] = poly[(i + 1) % poly.length]!
    const nx = -(qy - py), ny = qx - px
    const d0 = (a[0] - px) * nx + (a[1] - py) * ny
    const dd = dx * nx + dy * ny
    if (Math.abs(dd) < 1e-12) {
      if (d0 < 0) return null
    } else if (dd > 0) t0 = Math.max(t0, -d0 / dd)
    else t1 = Math.min(t1, -d0 / dd)
  }
  if (t1 - t0 < 1e-6) return null
  return [
    [a[0] + dx * t0, a[1] + dy * t0],
    [a[0] + dx * t1, a[1] + dy * t1],
  ]
}

/** Nearest point to p on the segment a–b. */
function nearest(p: Pt, a: Pt, b: Pt): { d: number; at: Pt } {
  const dx = b[0] - a[0], dy = b[1] - a[1]
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)))
  const at: Pt = [a[0] + dx * t, a[1] + dy * t]
  return { d: Math.hypot(p[0] - at[0], p[1] - at[1]), at }
}

function bounds(p: Pt[]) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const [x, y] of p) {
    minX = Math.min(minX, x)
    maxX = Math.max(maxX, x)
    minY = Math.min(minY, y)
    maxY = Math.max(maxY, y)
  }
  return { minX, maxX, minY, maxY }
}

/** Adds the raft under `feet` (each with the radius its disc needs). */
export function buildRaft(push: Push, feet: { x: number; y: number; r: number }[], s: RaftShape) {
  if (!feet.length) return
  // Models standing apart each get their own raft, around their own supports.
  if (s.type !== 'pads') {
    const groups = footGroups(feet, s)
    if (groups.length > 1) {
      for (const g of groups) oneRaft(push, g, s)
      return
    }
  }
  oneRaft(push, feet, s)
}

/**
 * Feet in groups that stand apart: two feet are in one group when they are closer than twice the
 * margin plus a cell, or three times the usual gap between neighbouring feet, whichever is more.
 */
export function footGroups<F extends { x: number; y: number }>(feet: F[], s: Pick<RaftShape, 'margin' | 'cell'>): F[][] {
  const n = feet.length
  if (n < 2) return [feet]
  const cellOf = (size: number) => {
    const grid = new Map<string, number[]>()
    feet.forEach((f, i) => {
      const k = `${Math.floor(f.x / size)},${Math.floor(f.y / size)}`
      const a = grid.get(k)
      if (a) a.push(i)
      else grid.set(k, [i])
    })
    return grid
  }
  /** Each foot's neighbours within `d`, by way of a grid of that size. */
  const around = (grid: Map<string, number[]>, size: number, i: number, d: number, each: (j: number, dist: number) => void) => {
    const f = feet[i]!
    const cx = Math.floor(f.x / size), cy = Math.floor(f.y / size)
    for (let a = -1; a <= 1; a++)
      for (let b = -1; b <= 1; b++)
        for (const j of grid.get(`${cx + a},${cy + b}`) ?? []) {
          if (j === i) continue
          const dist = Math.hypot(feet[j]!.x - f.x, feet[j]!.y - f.y)
          if (dist < d) each(j, dist)
        }
  }
  // The usual gap: the middle of each foot's distance to its nearest neighbour (looked for up to 20 mm).
  const near: number[] = []
  const g20 = cellOf(20)
  for (let i = 0; i < n; i++) {
    let best = Infinity
    around(g20, 20, i, 20, (_, d) => (best = Math.min(best, d)))
    if (best < Infinity) near.push(best)
  }
  near.sort((a, b) => a - b)
  const usual = near.length ? near[Math.floor(near.length / 2)]! : 0
  const gap = Math.max(10, 2 * s.margin + s.cell, 3 * usual)
  const par = Array.from({ length: n }, (_, i) => i)
  const find = (x: number) => {
    while (par[x] !== x) x = par[x] = par[par[x]!]!
    return x
  }
  const grid = cellOf(gap)
  for (let i = 0; i < n; i++) around(grid, gap, i, gap, (j) => (par[find(i)] = find(j)))
  const groups = new Map<number, F[]>()
  for (let i = 0; i < n; i++) {
    const r = find(i)
    const a = groups.get(r)
    if (a) a.push(feet[i]!)
    else groups.set(r, [feet[i]!])
  }
  return [...groups.values()]
}

function oneRaft(push: Push, feet: { x: number; y: number; r: number }[], s: RaftShape) {
  const T = s.thickness
  const pts = feet.map((f): Pt => [f.x, f.y])
  const disc = (f: { x: number; y: number; r: number }) => prism(push, circle(f.x, f.y, f.r), 0, T)
  if (s.type === 'pads') {
    feet.forEach(disc)
    return
  }
  if (s.type === 'solid' || s.type === 'holes' || s.type === 'slime') {
    // The rim slopes outward going up, so a scraper slides under it.
    const slope = Math.tan((Math.max(0, Math.min(60, s.slope)) * Math.PI) / 180)
    const inset = Math.min(s.margin * 0.8, slope * T)
    const steps = inset > 0.02 ? Math.max(1, Math.round(T / 0.1)) : 1
    const holes: Pt[][] = []
    if (s.type === 'holes') {
      const inside = grownHull(pts, s.margin - inset)
      const r = Math.max(0.5, (s.cell - s.bar) / 2)
      const c = Math.max(s.cell, 2 * r + 0.4)
      const { minX, maxX, minY, maxY } = bounds(inside)
      let j = 0
      for (let y = minY; y <= maxY; y += c * 0.866, j++)
        for (let x = minX + (j % 2 ? c / 2 : 0); x <= maxX; x += c) {
          const keep = inside.every(([px, py], i) => {
            const [qx, qy] = inside[(i + 1) % inside.length]!
            const len = Math.hypot(qx - px, qy - py) || 1
            return ((x - px) * -(qy - py) + (y - py) * (qx - px)) / len > r + s.bar
          })
          // A foot over a hole would have nothing to stand on.
          if (keep && feet.every((f) => Math.hypot(f.x - x, f.y - y) > r + f.r * 0.9)) holes.push(circle(x, y, r))
        }
    }
    if (s.type === 'slime') holes.push(...slimeHoles(grownHull(pts, s.margin - inset), feet, s.cell, s.bar))
    for (let i = 0; i < steps; i++) plate(push, grownHull(pts, s.margin - inset * (1 - (i + 1) / steps)), holes, (i / steps) * T, ((i + 1) / steps) * T)
    return
  }
  const w = s.bar / 2
  const bars: [Pt, Pt][] = []
  const bar = (a: Pt, b: Pt, keep = true) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (len < 1e-3) return
    const ux = ((b[0] - a[0]) / len) * w, uy = ((b[1] - a[1]) / len) * w
    prism(
      push,
      [
        [a[0] - ux + uy, a[1] - uy - ux],
        [b[0] + ux + uy, b[1] + uy - ux],
        [b[0] + ux - uy, b[1] + uy + ux],
        [a[0] - ux - uy, a[1] - uy + ux],
      ],
      0,
      T,
    )
    if (keep) bars.push([a, b])
  }
  if (s.type === 'beams') {
    for (const [i, j] of beams(pts)) bar(pts[i]!, pts[j]!)
    feet.forEach(disc)
    return
  }
  const hull = grownHull(pts, Math.max(0.3, s.margin - w))
  const { minX, maxX, minY, maxY } = bounds(hull)
  const add = (a: Pt, b: Pt) => {
    const c = clip(a, b, hull)
    if (c) bar(c[0], c[1])
  }
  const C = Math.max(s.cell, s.bar * 1.5)
  const mx = (minX + maxX) / 2, my = (minY + maxY) / 2
  const R = Math.hypot(maxX - minX, maxY - minY) / 2 + C
  if (s.type === 'honeycomb') {
    const e = C / Math.sqrt(3)
    const cols = Math.ceil(R / (1.5 * e)) + 1
    const rows = Math.ceil(R / C) + 1
    for (let i = -cols; i <= cols; i++)
      for (let j = -rows; j <= rows; j++) {
        const x = mx + i * 1.5 * e, y = my + (j + (i & 1 ? 0.5 : 0)) * C
        const v = (k: number): Pt => [x + e * Math.cos((k * Math.PI) / 3), y + e * Math.sin((k * Math.PI) / 3)]
        for (let k = 0; k < 3; k++) add(v(k), v(k + 1))
      }
  } else {
    const turn = s.type === 'cross' ? Math.PI / 4 : 0
    for (const ang of [turn, turn + Math.PI / 2]) {
      const ux = Math.cos(ang), uy = Math.sin(ang)
      for (let o = -Math.ceil(R / C) * C; o <= R; o += C) add([mx - uy * o - ux * R, my + ux * o - uy * R], [mx - uy * o + ux * R, my + ux * o + uy * R])
    }
  }
  for (let i = 0; i < hull.length; i++) bar(hull[i]!, hull[(i + 1) % hull.length]!)
  // Every foot gets a disc, tied to the lattice when it falls in the middle of a cell.
  for (const f of feet) {
    disc(f)
    let best = { d: Infinity, at: [f.x, f.y] as Pt }
    for (const [a, b] of bars) {
      const q = nearest([f.x, f.y], a, b)
      if (q.d < best.d) best = q
    }
    if (best.d < Infinity && best.d > f.r + w - 0.3) bar([f.x, f.y], best.at, false)
  }
}

/** Pairs to join: a tree that reaches every foot, plus each foot's nearest neighbours. */
function beams(pts: Pt[]): [number, number][] {
  const n = pts.length
  if (n < 2) return []
  const out = new Map<number, [number, number]>()
  const put = (i: number, j: number) => out.set(Math.min(i, j) * n + Math.max(i, j), [i, j])
  const d2 = (i: number, j: number) => (pts[i]![0] - pts[j]![0]) ** 2 + (pts[i]![1] - pts[j]![1]) ** 2
  const best = new Float64Array(n).fill(Infinity)
  const from = new Int32Array(n)
  const done = new Uint8Array(n)
  let cur = 0
  for (let k = 1; k < n; k++) {
    done[cur] = 1
    let next = -1
    for (let i = 0; i < n; i++) {
      if (done[i]) continue
      const d = d2(cur, i)
      if (d < best[i]!) {
        best[i] = d
        from[i] = cur
      }
      if (next < 0 || best[i]! < best[next]!) next = i
    }
    put(next, from[next]!)
    cur = next
  }
  if (n <= 1500)
    for (let i = 0; i < n; i++) {
      const near: number[] = []
      for (let j = 0; j < n; j++) if (j !== i && d2(i, j) < 225) near.push(j)
      near.sort((a, b) => d2(i, a) - d2(i, b))
      for (const j of near.slice(0, 3)) put(i, j)
    }
  return [...out.values()]
}

/** The same scatter every time for the same place. */
const rand = (i: number, j: number, k: number) => {
  const v = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453
  return v - Math.floor(v)
}

/** Keeps the part of a convex polygon where nx·x + ny·y ≤ c. */
function cut(poly: Pt[], nx: number, ny: number, c: number): Pt[] {
  const out: Pt[] = []
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!, b = poly[(i + 1) % poly.length]!
    const da = nx * a[0] + ny * a[1] - c, db = nx * b[0] + ny * b[1] - c
    if (da <= 0) out.push(a)
    if (da <= 0 !== db <= 0) {
      const t = da / (da - db)
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
    }
  }
  return out
}

const area = (p: Pt[]) => p.reduce((s, a, i) => s + (a[0] * p[(i + 1) % p.length]![1] - p[(i + 1) % p.length]![0] * a[1]) / 2, 0)

/**
 * Holes for the slime raft: the cells of a scattered Voronoi pattern, each shrunk by its own web
 * width and rounded off, so they come out as ovals of every size with organic webbing between.
 * None comes near a foot or the rim.
 */
function slimeHoles(inside: Pt[], feet: { x: number; y: number; r: number }[], cell: number, bar: number): Pt[][] {
  const { minX, maxX, minY, maxY } = bounds(inside)
  const c = Math.max(2, cell)
  const seeds: { x: number; y: number; w: number }[] = []
  let j = 0
  for (let y = minY - c; y <= maxY + c; y += c * 0.866, j++) {
    let i = 0
    for (let x = minX - c + (j % 2 ? c / 2 : 0); x <= maxX + c; x += c, i++) {
      // Now and then a seed is left out, so some cells come out twice the size.
      if (rand(i, j, 3) < 0.12) continue
      seeds.push({ x: x + (rand(i, j, 1) - 0.5) * c * 0.9, y: y + (rand(i, j, 2) - 0.5) * c * 0.9, w: bar * (0.5 + rand(i, j, 4) * 0.8) })
    }
  }
  const holes: Pt[][] = []
  for (const p of seeds) {
    let poly: Pt[] = [
      [p.x - c * 3, p.y - c * 3],
      [p.x + c * 3, p.y - c * 3],
      [p.x + c * 3, p.y + c * 3],
      [p.x - c * 3, p.y + c * 3],
    ]
    // Its Voronoi cell, pulled in from each neighbour by half the web between them.
    for (const q of seeds) {
      if (q === p) continue
      const dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy)
      if (d > c * 3 || d < 1e-6) continue
      poly = cut(poly, dx / d, dy / d, (dx * (p.x + q.x)) / (2 * d) + (dy * (p.y + q.y)) / (2 * d) - (p.w + q.w) / 4)
      if (poly.length < 3) break
    }
    // Clear of every foot, and of the rim.
    for (const f of feet) {
      if (poly.length < 3) break
      const dx = f.x - p.x, dy = f.y - p.y, d = Math.hypot(dx, dy)
      if (d > c * 4) continue
      if (d < f.r + p.w) {
        poly = []
        break
      }
      poly = cut(poly, dx / d, dy / d, (dx * f.x + dy * f.y) / d - f.r * 0.9 - p.w)
    }
    for (let i = 0; i < inside.length && poly.length >= 3; i++) {
      const [ax, ay] = inside[i]!, [bx, by] = inside[(i + 1) % inside.length]!
      const len = Math.hypot(bx - ax, by - ay) || 1
      // The outward side of a counter-clockwise edge.
      const nx = (by - ay) / len, ny = -(bx - ax) / len
      poly = cut(poly, nx, ny, nx * ax + ny * ay - bar * 1.2)
    }
    if (poly.length < 3 || Math.abs(area(poly)) < Math.max(0.6, bar * bar)) continue
    // Rounded off: corners cut four times over.
    for (let k = 0; k < 4; k++)
      poly = poly.flatMap((a, i): Pt[] => {
        const b = poly[(i + 1) % poly.length]!
        return [
          [a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25],
          [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75],
        ]
      })
    // Every hole wound the same way as the round ones.
    if (area(poly) < 0) poly.reverse()
    holes.push(poly)
  }
  return holes
}
