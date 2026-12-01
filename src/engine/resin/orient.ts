// Auto-orient for resin. Resin prints hang from the plate and peel off a film on every layer, so the
// best way up is rarely flat: it keeps each layer's area (the peel force) small and steady, leaves
// little hanging, starts in few places, and keeps support marks and stepping off what shows.
import { Quaternion, Vector3 } from 'three'

export type OrientGoal = 'balanced' | 'supports' | 'peel' | 'surface' | 'fast'

export const ORIENT_GOALS: Record<OrientGoal, { label: string; what: string }> = {
  balanced: { label: 'Balanced', what: 'Small layers, few supports, sensible height. Start here.' },
  supports: { label: 'Fewest supports', what: 'Least overhanging area and fewest places that start in mid-air: less to clean up.' },
  peel: { label: 'Gentlest peel', what: 'Smallest layers without sudden jumps: for big flat parts and prints that fail or rip off.' },
  surface: { label: 'Best surface', what: 'Avoids near-flat slopes (where layer steps show) and marks on big faces.' },
  fast: { label: 'Fastest', what: 'Lowest height: fewer layers.' },
}

/** A side of the model, as it stands now, to keep free of support marks. */
export type CleanSide = 'none' | 'top' | 'front' | 'back' | 'left' | 'right' | 'bottom'
export const CLEAN_SIDES: Record<CleanSide, [number, number, number] | null> = {
  none: null,
  top: [0, 0, 1],
  bottom: [0, 0, -1],
  front: [0, -1, 0],
  back: [0, 1, 0],
  left: [-1, 0, 0],
  right: [1, 0, 0],
}

export interface ResinOrient {
  /** Unit vector (in the model's current frame) that should point at the plate. */
  down: [number, number, number]
  /** Turn it 90° on the plate afterwards, so it fits. */
  turn: boolean
  fits: boolean
  /** Surface hanging flatter than 45° (mm²), and how much of that is on the side to keep clean. */
  overhang: number
  marks: number
  /** Places that start in mid-air. */
  starts: number
  height: number
  /** Largest layer, and the largest jump in area between neighbouring slabs (mm²). */
  peak: number
  jump: number
  /** Surface near-flat enough for layer steps to show (mm²). */
  steps: number
  score: number
}

export interface OrientJob {
  positions: Float32Array
  goal: OrientGoal
  clean?: CleanSide
  /** Build volume (mm); `sizeZ` already less the lift. */
  size: { x: number; y: number; z: number }
}

const WEIGHTS: Record<OrientGoal, { overhang: number; starts: number; height: number; peak: number; jump: number; steps: number }> = {
  balanced: { overhang: 1, starts: 0.5, height: 0.6, peak: 1, jump: 0.7, steps: 0.4 },
  supports: { overhang: 2, starts: 1, height: 0.2, peak: 0.3, jump: 0.3, steps: 0.1 },
  peel: { overhang: 0.5, starts: 0.2, height: 0.2, peak: 2, jump: 2, steps: 0.1 },
  surface: { overhang: 1.2, starts: 0.4, height: 0.2, peak: 0.5, jump: 0.4, steps: 2 },
  fast: { overhang: 0.2, starts: 0.1, height: 30, peak: 0.4, jump: 0.3, steps: 0.1 },
}

const SLABS = 64
const COS45 = Math.SQRT1_2
const COS20 = Math.cos((20 * Math.PI) / 180)
const COS2 = Math.cos((2 * Math.PI) / 180)
type V = [number, number, number]

interface Mesh {
  /** Triangles (sampled on big meshes): unit normal, area, and corners. */
  n: Float32Array
  a: Float32Array
  p: Float32Array
  tris: number
  /** Welded vertices and their neighbours, for counting starting points. */
  v: Float32Array
  head: Int32Array
  next: Int32Array
}

function prepare(all: Float32Array): Mesh {
  const total = Math.floor(all.length / 9)
  const step = Math.max(1, Math.ceil(total / 60_000))
  const tris = Math.ceil(total / step)
  const n = new Float32Array(tris * 3)
  const a = new Float32Array(tris)
  const p = new Float32Array(tris * 9)
  for (let k = 0; k < tris; k++) {
    const o = k * step * 9
    p.set(all.subarray(o, o + 9), k * 9)
    const ux = all[o + 3]! - all[o]!, uy = all[o + 4]! - all[o + 1]!, uz = all[o + 5]! - all[o + 2]!
    const vx = all[o + 6]! - all[o]!, vy = all[o + 7]! - all[o + 1]!, vz = all[o + 8]! - all[o + 2]!
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx
    const l = Math.hypot(x, y, z)
    a[k] = (l / 2) * step
    if (l > 0) n.set([x / l, y / l, z / l], k * 3)
  }
  const ids = new Map<string, number>()
  const verts: number[] = []
  const idx = new Int32Array(total * 3)
  for (let i = 0; i < total * 3; i++) {
    const x = all[i * 3]!, y = all[i * 3 + 1]!, z = all[i * 3 + 2]!
    const key = `${Math.round(x * 1e3)},${Math.round(y * 1e3)},${Math.round(z * 1e3)}`
    let id = ids.get(key)
    if (id === undefined) {
      ids.set(key, (id = verts.length / 3))
      verts.push(x, y, z)
    }
    idx[i] = id
  }
  const nv = verts.length / 3
  const head = new Int32Array(nv + 1)
  for (let i = 0; i < idx.length; i++) head[idx[i]! + 1]! += 2
  for (let i = 0; i < nv; i++) head[i + 1]! += head[i]!
  const next = new Int32Array(idx.length * 2)
  const at = head.slice(0, nv)
  for (let t = 0; t < total; t++)
    for (let k = 0; k < 3; k++) {
      const v = idx[t * 3 + k]!
      next[at[v]!++] = idx[t * 3 + ((k + 1) % 3)]!
      next[at[v]!++] = idx[t * 3 + ((k + 2) % 3)]!
    }
  return { n, a, p, tris, v: new Float32Array(verts), head, next }
}

/** Vertices lower than everything they connect to (a flat bottom counts once). */
function countStarts(m: Mesh, d: V) {
  const nv = m.v.length / 3
  const h = new Float32Array(nv)
  for (let i = 0; i < nv; i++) h[i] = -(m.v[i * 3]! * d[0] + m.v[i * 3 + 1]! * d[1] + m.v[i * 3 + 2]! * d[2])
  let count = 0
  for (let i = 0; i < nv; i++) {
    let low = true
    for (let k = m.head[i]!; k < m.head[i + 1]! && low; k++) {
      const j = m.next[k]!
      const diff = h[j]! - h[i]!
      if (j !== i && (diff < -1e-3 || (Math.abs(diff) <= 1e-3 && j < i))) low = false
    }
    if (low) count++
  }
  return count
}

function measure(m: Mesh, d: V, clean: V | null, size: OrientJob['size']): Omit<ResinOrient, 'score' | 'starts'> {
  const q = new Quaternion().setFromUnitVectors(new Vector3(...d), new Vector3(0, 0, -1))
  const ax = new Vector3(1, 0, 0).applyQuaternion(q.clone().invert())
  const ay = new Vector3(0, 1, 0).applyQuaternion(q.clone().invert())
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < m.v.length; i += 3) {
    const x = m.v[i]!, y = m.v[i + 1]!, z = m.v[i + 2]!
    const c = [x * ax.x + y * ax.y + z * ax.z, x * ay.x + y * ay.y + z * ay.z, -(x * d[0] + y * d[1] + z * d[2])]
    for (let k = 0; k < 3; k++) {
      if (c[k]! < lo[k]!) lo[k] = c[k]!
      if (c[k]! > hi[k]!) hi[k] = c[k]!
    }
  }
  const height = hi[2]! - lo[2]!
  const slab = height / SLABS || 1
  let overhang = 0
  let marks = 0
  let steps = 0
  // The cross-section at a height is the downward area below it minus the upward area below it.
  const gain = new Float64Array(SLABS + 1)
  for (let t = 0; t < m.tris; t++) {
    const area = m.a[t]!
    if (!area) continue
    const f = m.n[t * 3]! * d[0] + m.n[t * 3 + 1]! * d[1] + m.n[t * 3 + 2]! * d[2]
    if (f > COS45) {
      overhang += area
      if (clean && m.n[t * 3]! * clean[0] + m.n[t * 3 + 1]! * clean[1] + m.n[t * 3 + 2]! * clean[2] > 0.3) marks += area
    }
    const g = Math.abs(f)
    if (g > COS20 && g < COS2) steps += area
    const o = t * 9
    let a = Infinity
    let b = -Infinity
    for (let k = 0; k < 9; k += 3) {
      const h = -(m.p[o + k]! * d[0] + m.p[o + k + 1]! * d[1] + m.p[o + k + 2]! * d[2]) - lo[2]!
      a = Math.min(a, h)
      b = Math.max(b, h)
    }
    const i0 = Math.max(0, Math.min(SLABS - 1, Math.floor(a / slab)))
    const i1 = Math.max(0, Math.min(SLABS - 1, Math.floor(b / slab)))
    const share = (f * area) / (i1 - i0 + 1)
    for (let i = i0; i <= i1; i++) gain[i]! += share
  }
  let sum = 0
  let peak = 0
  let jump = 0
  for (let i = 0; i < SLABS; i++) {
    sum += gain[i]!
    peak = Math.max(peak, sum)
    jump = Math.max(jump, gain[i]!)
  }
  const w = hi[0]! - lo[0]!
  const l = hi[1]! - lo[1]!
  const straight = w <= size.x && l <= size.y
  const turned = l <= size.x && w <= size.y
  return { down: d, turn: !straight && turned, fits: (straight || turned) && height <= size.z, overhang, marks, height, peak, jump, steps }
}

const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const unit = (v: V): V => {
  const l = Math.hypot(...v) || 1
  return [v[0] / l, v[1] / l, v[2] / l]
}

function candidates(m: Mesh): V[] {
  const out: V[] = [[0, 0, -1], [0, 0, 1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]]
  const N = 180
  for (let i = 0; i < N; i++) {
    const z = 1 - (2 * i + 1) / N
    const r = Math.sqrt(1 - z * z)
    const a = i * Math.PI * (3 - Math.sqrt(5))
    out.push([r * Math.cos(a), r * Math.sin(a), z])
  }
  // The model's biggest flat faces, for parts that really do want to stand on one.
  const faces = new Map<string, { n: V; area: number }>()
  for (let t = 0; t < m.tris; t++) {
    const n: V = [m.n[t * 3]!, m.n[t * 3 + 1]!, m.n[t * 3 + 2]!]
    const k = n.map((c) => Math.round(c * 30)).join()
    const b = faces.get(k)
    if (b) b.area += m.a[t]!
    else if (m.a[t]) faces.set(k, { n, area: m.a[t]! })
  }
  for (const f of [...faces.values()].sort((a, b) => b.area - a.area).slice(0, 14)) out.push(f.n)
  return out
}

/** Ranks ways to print the model, best first, leaving out near-duplicates. */
export function rankResin(job: OrientJob, count = 6): ResinOrient[] {
  if (job.positions.length < 9) return []
  const m = prepare(job.positions)
  const clean = CLEAN_SIDES[job.clean ?? 'none']
  const w = WEIGHTS[job.goal]
  const run = (dirs: V[]) => dirs.map((d) => ({ ...measure(m, d, clean, job.size), starts: countStarts(m, d) }))
  let all = run(candidates(m))
  // Each measure is compared with its middle value over every way up, so units and sizes don't matter.
  const middle = (f: (c: (typeof all)[number]) => number) => {
    const v = all.map(f).sort((a, b) => a - b)
    return Math.max(v[Math.floor(v.length / 2)]!, v[v.length - 1]! * 0.05, 1e-6)
  }
  const mid = { overhang: middle((c) => c.overhang), starts: middle((c) => c.starts), height: middle((c) => c.height), peak: middle((c) => c.peak), jump: middle((c) => c.jump), steps: middle((c) => c.steps), marks: middle((c) => c.marks) }
  const score = (c: (typeof all)[number]) =>
    (w.overhang * c.overhang) / mid.overhang +
    (w.starts * c.starts) / mid.starts +
    (w.height * c.height) / mid.height +
    (w.peak * c.peak) / mid.peak +
    (w.jump * c.jump) / mid.jump +
    (w.steps * c.steps) / mid.steps +
    (clean ? (3 * c.marks) / mid.marks : 0) +
    (c.fits ? 0 : 100)
  // Look closer around the best few.
  for (const spread of [0.14, 0.06]) {
    const best = [...all].sort((a, b) => score(a) - score(b)).slice(0, 5)
    const extra: V[] = []
    for (const { down: d } of best) {
      const u = unit(Math.abs(d[2]) < 0.9 ? [d[1], -d[0], 0] : [0, d[2], -d[1]])
      const v: V = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]]
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2
        const c = Math.cos(a) * spread, s = Math.sin(a) * spread
        extra.push(unit([d[0] + u[0] * c + v[0] * s, d[1] + u[1] * c + v[1] * s, d[2] + u[2] * c + v[2] * s]))
      }
    }
    all = all.concat(run(extra))
  }
  const out: ResinOrient[] = []
  for (const c of all.map((x) => ({ ...x, score: score(x) })).sort((a, b) => a.score - b.score)) {
    if (out.some((o) => dot(o.down, c.down) > 0.94)) continue
    out.push(c)
    if (out.length >= count) break
  }
  return out
}

/** The same measures for the way the model stands now. */
export function measureResin(job: OrientJob, down: V = [0, 0, -1]): Omit<ResinOrient, 'score'> {
  const m = prepare(job.positions)
  return { ...measure(m, down, CLEAN_SIDES[job.clean ?? 'none'], job.size), starts: countStarts(m, down) }
}
