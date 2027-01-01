// The last look at finished supports: nothing but a tip may touch the model. Every post, brace, foot
// and branch is measured against the model's own triangles, so even a cape thinner than a layer
// counts, whichever way its faces point. A support that touches is led another way or made slimmer;
// when neither works it is taken out. Both engines use this file; the Blood engine measures with
// `BloodClearance` (geo.ts), which gives the same answers as `Clearance` here.

import type { Strand } from './organic.ts'

interface V3 {
  x: number
  y: number
  z: number
}
/** A support, as the generators keep it. */
interface Pin {
  c: V3
  e: V3
  f: V3
  base: number
  /** Standing on the model at a slant: where its pointed foot touches. */
  g?: V3
  tr: number
  sr: number
  pull: number
}

/** Air every part keeps from the model (mm); closer than this, cured resin bridges the gap. */
export const AIR = 0.1

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/** Measures how close things come to a model. */
export interface Clear {
  /** Whether the round bar from `a` (radius ra) to `b` (radius rb) comes within `air` of the model. */
  touches(a: V3, ra: number, b: V3, rb: number, air?: number): boolean
}

/** The cubes the model's triangles are sorted into: their low corner, size, and how many each way. */
export function cubesOf(p: Float32Array): { lo: [number, number, number]; cell: number; n: [number, number, number] } {
  const lo: [number, number, number] = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < p.length; i += 3)
    for (let k = 0; k < 3; k++) {
      const v = p[i + k]!
      if (v < lo[k]!) lo[k] = v
      if (v > hi[k]!) hi[k] = v
    }
  if (!p.length) lo.fill(0), hi.fill(0)
  const size = [0, 1, 2].map((k) => Math.max(0.01, hi[k]! - lo[k]!))
  const cell = Math.max(0.5, Math.cbrt((size[0]! * size[1]! * size[2]!) / 6e6))
  return { lo, cell, n: size.map((s) => Math.floor(s / cell) + 1) as [number, number, number] }
}

/** How far from `a` along `d` (unit) the model's surface is, looking no further than `far`; null if it isn't there. */
export function reach(m: Clear, a: V3, d: V3, far: number): number | null {
  const at = (k: number): V3 => ({ x: a.x + d.x * k, y: a.y + d.y * k, z: a.z + d.z * k })
  const R = 0.005
  for (let k = 0; k < far; k += 0.25) {
    if (!m.touches(at(k), R, at(k + 0.25), R, 0)) continue
    let lo = k, hi = k + 0.25
    for (let i = 0; i < 6; i++) {
      const mid = (lo + hi) / 2
      if (m.touches(at(lo), R, at(mid), R, 0)) hi = mid
      else lo = mid
    }
    return hi
  }
  return null
}

/** The model's triangles sorted into small cubes, to measure how close a bar comes to them. */
export class Clearance implements Clear {
  private p: Float32Array
  private cell: number
  private lo: [number, number, number]
  private n: [number, number, number]
  private start: Uint32Array
  private list: Uint32Array
  private seen: Uint32Array
  private turn = 0

  constructor(p: Float32Array) {
    this.p = p
    const { lo, cell, n } = cubesOf(p)
    this.lo = lo
    this.cell = cell
    this.n = n
    const [nx, ny, nz] = this.n
    const start = new Uint32Array(nx * ny * nz + 1)
    const tris = p.length / 9
    const each = (fn: (cell: number, t: number) => void) => {
      for (let t = 0; t < tris; t++) {
        const o = t * 9
        const x0 = this.at(Math.min(p[o]!, p[o + 3]!, p[o + 6]!), 0), x1 = this.at(Math.max(p[o]!, p[o + 3]!, p[o + 6]!), 0)
        const y0 = this.at(Math.min(p[o + 1]!, p[o + 4]!, p[o + 7]!), 1), y1 = this.at(Math.max(p[o + 1]!, p[o + 4]!, p[o + 7]!), 1)
        const z0 = this.at(Math.min(p[o + 2]!, p[o + 5]!, p[o + 8]!), 2), z1 = this.at(Math.max(p[o + 2]!, p[o + 5]!, p[o + 8]!), 2)
        for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) fn((z * ny + y) * nx + x, t)
      }
    }
    each((c) => start[c + 1]!++)
    for (let i = 1; i < start.length; i++) start[i]! += start[i - 1]!
    const fill = start.slice()
    const list = new Uint32Array(start[start.length - 1]!)
    each((c, t) => (list[fill[c]!++] = t))
    this.start = start
    this.list = list
    this.seen = new Uint32Array(tris)
  }

  private at(v: number, k: 0 | 1 | 2) {
    return clamp(Math.floor((v - this.lo[k]) / this.cell), 0, this.n[k] - 1)
  }

  /** Whether the round bar from `a` (radius ra) to `b` (radius rb) comes within `air` of the model. */
  touches(a: V3, ra: number, b: V3, rb: number, air = AIR): boolean {
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz)
    // In short pieces, each as thick as its thicker end: few cells to look in, and tapers stay close.
    const n = Math.max(1, Math.ceil(len / (ra === rb ? 1 : 0.4)))
    for (let i = 0; i < n; i++) {
      const k = i / n, m = (i + 1) / n
      const r = Math.max(ra + (rb - ra) * k, ra + (rb - ra) * m) + air
      if (this.near(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, a.z + (b.z - a.z) * k, a.x + (b.x - a.x) * m, a.y + (b.y - a.y) * m, a.z + (b.z - a.z) * m, r)) return true
    }
    return false
  }

  private near(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number): boolean {
    const { p, lo, n, cell, start, list, seen } = this
    const x0 = Math.min(ax, bx) - r, x1 = Math.max(ax, bx) + r
    const y0 = Math.min(ay, by) - r, y1 = Math.max(ay, by) + r
    const z0 = Math.min(az, bz) - r, z1 = Math.max(az, bz) + r
    if (x1 < lo[0] || y1 < lo[1] || z1 < lo[2] || x0 > lo[0] + n[0] * cell || y0 > lo[1] + n[1] * cell || z0 > lo[2] + n[2] * cell) return false
    const turn = ++this.turn
    const i0 = this.at(x0, 0), i1 = this.at(x1, 0), j0 = this.at(y0, 1), j1 = this.at(y1, 1)
    for (let z = this.at(z0, 2), ze = this.at(z1, 2); z <= ze; z++)
      for (let y = j0; y <= j1; y++) {
        const row = (z * n[1] + y) * n[0]
        for (let x = i0; x <= i1; x++)
          for (let q = start[row + x]!, e = start[row + x + 1]!; q < e; q++) {
            const t = list[q]!
            if (seen[t] === turn) continue
            seen[t] = turn
            const o = t * 9
            if (Math.min(p[o]!, p[o + 3]!, p[o + 6]!) > x1 || Math.max(p[o]!, p[o + 3]!, p[o + 6]!) < x0) continue
            if (Math.min(p[o + 1]!, p[o + 4]!, p[o + 7]!) > y1 || Math.max(p[o + 1]!, p[o + 4]!, p[o + 7]!) < y0) continue
            if (Math.min(p[o + 2]!, p[o + 5]!, p[o + 8]!) > z1 || Math.max(p[o + 2]!, p[o + 5]!, p[o + 8]!) < z0) continue
            if (barToTri(ax, ay, az, bx, by, bz, p, o, r * r)) return true
          }
      }
    return false
  }
}

/** Whether the segment a-b comes within √r2 of the triangle at `o`. */
function barToTri(ax: number, ay: number, az: number, bx: number, by: number, bz: number, p: Float32Array, o: number, r2: number): boolean {
  const x1 = p[o]!, y1 = p[o + 1]!, z1 = p[o + 2]!, x2 = p[o + 3]!, y2 = p[o + 4]!, z2 = p[o + 5]!, x3 = p[o + 6]!, y3 = p[o + 7]!, z3 = p[o + 8]!
  if (segSeg(ax, ay, az, bx, by, bz, x1, y1, z1, x2, y2, z2) < r2) return true
  if (segSeg(ax, ay, az, bx, by, bz, x2, y2, z2, x3, y3, z3) < r2) return true
  if (segSeg(ax, ay, az, bx, by, bz, x3, y3, z3, x1, y1, z1) < r2) return true
  // Over the middle of the triangle: an end close to its plane, or straight through it.
  const ux = x2 - x1, uy = y2 - y1, uz = z2 - z1, vx = x3 - x1, vy = y3 - y1, vz = z3 - z1
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
  const nn = nx * nx + ny * ny + nz * nz
  if (nn < 1e-18) return false
  const da = (ax - x1) * nx + (ay - y1) * ny + (az - z1) * nz, db = (bx - x1) * nx + (by - y1) * ny + (bz - z1) * nz
  const over = (x: number, y: number, z: number) => {
    const wx = x - x1, wy = y - y1, wz = z - z1
    const g = ((uy * wz - uz * wy) * nx + (uz * wx - ux * wz) * ny + (ux * wy - uy * wx) * nz) / nn
    const b = ((wy * vz - wz * vy) * nx + (wz * vx - wx * vz) * ny + (wx * vy - wy * vx) * nz) / nn
    return g >= 0 && b >= 0 && g + b <= 1
  }
  if ((da * da) / nn < r2 && over(ax, ay, az)) return true
  if ((db * db) / nn < r2 && over(bx, by, bz)) return true
  if (da * db < 0) {
    const k = da / (da - db)
    if (over(ax + (bx - ax) * k, ay + (by - ay) * k, az + (bz - az) * k)) return true
  }
  return false
}

/** Squared distance between two segments. */
function segSeg(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, dx: number, dy: number, dz: number): number {
  const ux = bx - ax, uy = by - ay, uz = bz - az, vx = dx - cx, vy = dy - cy, vz = dz - cz, wx = ax - cx, wy = ay - cy, wz = az - cz
  const a = ux * ux + uy * uy + uz * uz, e = vx * vx + vy * vy + vz * vz, f = vx * wx + vy * wy + vz * wz
  let s = 0, t = 0
  if (a < 1e-14) t = e < 1e-14 ? 0 : clamp(f / e, 0, 1)
  else {
    const c = ux * wx + uy * wy + uz * wz
    if (e < 1e-14) s = clamp(-c / a, 0, 1)
    else {
      const b = ux * vx + uy * vy + uz * vz, den = a * e - b * b
      s = den > 1e-14 ? clamp((b * f - c * e) / den, 0, 1) : 0
      t = (b * s + f) / e
      if (t < 0) (t = 0), (s = clamp(-c / a, 0, 1))
      else if (t > 1) (t = 1), (s = clamp((b - c) / a, 0, 1))
    }
  }
  return (wx + ux * s - vx * t) ** 2 + (wy + uy * s - vy * t) ** 2 + (wz + uz * s - vz * t) ** 2
}

/** How much of a tip, from the contact back, may be near the model: it has to touch there. */
const tipShare = (len: number, r: number) => Math.min(len * 0.75, Math.max(0.8, r * 3))

/** The point `back` mm from `to` on the way to `from`. */
const before = (from: V3, to: V3, back: number): { at: V3; k: number } => {
  const len = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z) || 1
  const k = Math.max(0, 1 - back / len)
  return { at: { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k, z: from.z + (to.z - from.z) * k }, k }
}

interface Plate {
  raft: number
  /** Radius of a foot for a post of radius r. */
  foot: (r: number) => number
}

const tipClear = (m: Clear, q: Pin) => {
  const len = Math.hypot(q.c.x - q.e.x, q.c.y - q.e.y, q.c.z - q.e.z)
  const { at, k } = before(q.e, q.c, tipShare(len, q.tr))
  return !m.touches(q.e, q.sr, at, q.sr + (q.tr - q.sr) * k)
}
const postClear = (m: Clear, f: V3, r: number, s: Plate) => {
  const foot = Math.min(s.raft + 1.5, s.raft + (f.z - s.raft) * 0.5)
  return !m.touches({ x: f.x, y: f.y, z: s.raft }, s.foot(r), { x: f.x, y: f.y, z: foot }, r) && !m.touches({ x: f.x, y: f.y, z: foot }, r, f, r)
}

/** A support standing on the model: where it touches, and where its pointed foot has reached full width. */
export function footOf(q: Pin): { g: V3; foot: V3 } {
  const g = q.g ?? { x: q.c.x, y: q.c.y, z: q.base }
  const len = Math.hypot(q.e.x - g.x, q.e.y - g.y, q.e.z - g.z) || 1
  const k = Math.min(1.5, len * 0.4) / len
  return { g, foot: { x: g.x + (q.e.x - g.x) * k, y: g.y + (q.e.y - g.y) * k, z: g.z + (q.e.z - g.z) * k } }
}

/** Whether only the tip of this support touches the model (and its pointed foot, where it stands on it). */
export function pinClear(m: Clear, q: Pin, s: Plate): boolean {
  if (!tipClear(m, q)) return false
  if (q.base > 0) {
    const { foot, g } = footOf(q)
    const { at, k } = before(foot, g, tipShare(Math.hypot(foot.x - g.x, foot.y - g.y, foot.z - g.z), q.tr))
    return !m.touches(foot, q.sr, q.e, q.sr) && !m.touches(at, q.sr + (q.tr - q.sr) * k, foot, q.sr)
  }
  if (q.f !== q.e && m.touches(q.f, q.sr, q.e, q.sr)) return false
  return postClear(m, q.f, q.sr, s)
}

export interface Settled<P> {
  kept: P[]
  /** Supports led another way or slimmed, so only their tip touches. */
  moved: number
  /** Supports taken out: every way to them runs through the model. */
  cut: V3[]
}

/**
 * Leaves only supports whose tip alone touches the model. `onModel`: whether a
 * support may stand on the model. `slimmest`: how thin a post may get.
 */
export function settlePins<P extends Pin>(m: Clear, pins: P[], s: Plate & { tipLength: number; lean: boolean; onModel: boolean; slimmest: (q: P, top: number) => number }): Settled<P> {
  const out: Settled<P> = { kept: [], moved: 0, cut: [] }
  for (const q of pins) {
    if (pinClear(m, q, s)) {
      out.kept.push(q)
      continue
    }
    const way = otherWay(m, q, s)
    if (way) {
      Object.assign(q, way)
      // `f` and `e` are the same point where the post stands straight under the tip.
      out.kept.push(q)
      out.moved++
    } else out.cut.push(q.c)
  }
  return out
}

const LEANS = [1, 2, 3, 4.5, 6, 8, 10, 13, 16]
/** How far a tip may tilt from its own direction, and around it. */
const TILTS = [0.35, 0.7]

function otherWay<P extends Pin>(m: Clear, q: P, s: Parameters<typeof settlePins<P>>[2]): Partial<Pin> | null {
  const room = q.c.z - s.raft
  const ends: { e: V3; sr: number }[] = []
  const thin = Math.max(q.tr, s.slimmest(q, q.e.z))
  const sizes = [q.sr, ...(thin < q.sr * 0.95 ? [thin] : [])]
  const was = { x: q.e.x - q.c.x, y: q.e.y - q.c.y, z: q.e.z - q.c.z }
  const l = Math.hypot(was.x, was.y, was.z) || 1
  const dirs: V3[] = [{ x: was.x / l, y: was.y / l, z: was.z / l }, { x: 0, y: 0, z: -1 }]
  for (const tilt of TILTS) for (let a = 0; a < 8; a++) dirs.push({ x: Math.cos((a * Math.PI) / 4) * Math.sin(tilt), y: Math.sin((a * Math.PI) / 4) * Math.sin(tilt), z: -Math.cos(tilt) })
  for (const sr of sizes)
    for (const d of dirs)
      for (const share of [1, 1.6, 0.6]) {
        if (d.z > -0.7) continue
        const len = Math.min(s.tipLength * share, (room * 0.5) / -d.z)
        if (len < 0.3) continue
        const e = { x: q.c.x + d.x * len, y: q.c.y + d.y * len, z: q.c.z + d.z * len }
        if (!tipClear(m, { ...q, e, sr })) continue
        // Straight down from here.
        if (postClear(m, e, sr, s)) return { e, f: e, sr, base: 0, g: undefined }
        ends.push({ e, sr })
      }
  if (s.lean)
    for (const len of LEANS)
      for (const { e, sr } of ends)
        for (const steep of [1, 1.7]) {
          if (e.z - len * steep < s.raft + 1) continue
          for (let a = 0; a < 16; a++) {
            const f = { x: e.x + Math.cos((a * Math.PI) / 8) * len, y: e.y + Math.sin((a * Math.PI) / 8) * len, z: e.z - len * steep }
            if (postClear(m, f, sr, s) && !m.touches(f, sr, e, sr)) return { e, f, sr, base: 0, g: undefined }
          }
        }
  // No way to the plate: a strut to another part of the model, pointed at both ends.
  if (s.onModel)
    for (const d of dirs) {
      if (d.z > -0.7) continue
      const start = { x: q.c.x + d.x * 0.15, y: q.c.y + d.y * 0.15, z: q.c.z + d.z * 0.15 }
      const far = reach(m, start, d, 25)
      if (far === null) continue
      const gap = far + 0.15
      if (gap < 0.5) continue
      const on = (k: number): V3 => ({ x: q.c.x + d.x * k, y: q.c.y + d.y * k, z: q.c.z + d.z * k })
      const g = on(gap)
      const e = on(Math.min(s.tipLength, gap * 0.4))
      for (const sr of [Math.min(q.sr, Math.max(q.tr, gap * 0.25)), q.tr]) {
        const strut = { ...q, e, f: e, base: g.z, g, sr }
        if (pinClear(m, strut, s)) return { e, f: e, base: g.z, g, sr }
      }
    }
  return null
}

/**
 * For supports that melt together (trees, webs, woven posts): takes out every strand that touches the
 * model, then whatever no longer reaches the raft. Returns what is left, and which tips still hang on it.
 */
export function settleStrands(m: Clear, strands: Strand[], ends: V3[], raft: number, blend: number): { strands: Strand[]; held: boolean[]; cut: number } {
  const air = AIR + blend * 0.5
  const isEnd = (p: V3) => ends.some((e) => Math.abs(e.x - p.x) < 1e-3 && Math.abs(e.y - p.y) < 1e-3 && Math.abs(e.z - p.z) < 1e-3)
  const ok = strands.map((st) => {
    // The beads past a tip's lower end run on into the tip itself, which was looked at already.
    let last = st.length - 1
    for (let i = st.length - 1; i >= 0; i--)
      if (isEnd(st[i]!)) {
        last = i
        break
      }
    for (let i = 1; i <= last; i++) if (m.touches(st[i - 1]!, st[i - 1]!.r, st[i]!, st[i]!.r, i === last ? AIR : air)) return false
    return true
  })
  const live = strands.filter((_, i) => ok[i])
  // What hangs together: strands whose sides meet, from the raft up.
  const CELL = 2.5
  const grid = new Map<string, { s: number; p: V3; r: number }[]>()
  const beads = live.map((st) => {
    const out: { p: V3; r: number }[] = []
    for (let i = 0; i < st.length; i++) {
      const b = st[i]!, a = st[Math.max(0, i - 1)]!
      const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / 0.25))
      for (let k = i ? 1 : n; k <= n; k++) out.push({ p: { x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n, z: a.z + ((b.z - a.z) * k) / n }, r: a.r + ((b.r - a.r) * k) / n })
    }
    return out
  })
  const cellOf = (v: number) => Math.floor(v / CELL)
  beads.forEach((list, s) => {
    for (const b of list) {
      const k = `${cellOf(b.p.x)},${cellOf(b.p.y)},${cellOf(b.p.z)}`
      const c = grid.get(k)
      if (c) c.push({ s, ...b })
      else grid.set(k, [{ s, ...b }])
    }
  })
  const around = function* (p: V3) {
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) yield* grid.get(`${cellOf(p.x) + x},${cellOf(p.y) + y},${cellOf(p.z) + z}`) ?? []
  }
  const grounded = beads.map((list) => list.some((b) => b.p.z - b.r <= raft + 0.05))
  const queue = grounded.map((g, i) => (g ? i : -1)).filter((i) => i >= 0)
  while (queue.length) {
    const s = queue.pop()!
    for (const b of beads[s]!)
      for (const o of around(b.p)) {
        if (grounded[o.s] || Math.hypot(o.p.x - b.p.x, o.p.y - b.p.y, o.p.z - b.p.z) > b.r + o.r) continue
        grounded[o.s] = true
        queue.push(o.s)
      }
  }
  const held = ends.map((e) => {
    for (const o of around(e)) if (grounded[o.s] && Math.hypot(o.p.x - e.x, o.p.y - e.y, o.p.z - e.z) <= o.r) return true
    return false
  })
  // A strand that only led to a tip which lost its hold goes with it.
  const out = live.filter((_, i) => grounded[i])
  return { strands: out, held, cut: strands.length - out.length }
}
