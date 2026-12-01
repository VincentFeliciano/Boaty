// The Voronoi web: an open foam of rounded cells under a model. Tips share strands on the way down,
// strands are as thick as what they carry needs, joints sit where they cost least, and braces go only
// where a strand would stand free for too long. Every strand carries a tip or braces one that does.

import { buckleRadius } from './loads.ts'
import { postStrand, type Bead, type P3, type Strand } from './organic.ts'

/** Where a support's tip ends, and how thick it is there. */
export interface WebTip extends P3 {
  r: number
  /** Radius where it touches the model. */
  tr: number
  /** The hardest pull on it (N). */
  pull: number
}
/** How closely what carries a tip is braced. */
export type WebFill = 'lean' | 'balanced' | 'full'
export const FILLS: Record<WebFill, string> = { lean: 'Least resin', balanced: 'Balanced', full: 'Full web' }

export interface WebOptions {
  /** Cell width (mm). */
  cell: number
  /** Strand radius in the middle of a strand (mm). */
  strand: number
  fill: WebFill
  raft: number
  /** Whether a straight bar fits without touching the model. */
  clear: (a: P3, b: P3, r: number) => boolean
  /** How wide a foot is for a post of radius r. */
  flare: (r: number) => number
  /** Whether a post fits from the raft up to z. */
  column: (x: number, y: number, z: number, r: number) => boolean
}
export interface Web {
  strands: Strand[]
  /** Where the web stands on the raft. */
  feet: { x: number; y: number; z: number; r: number }[]
  /** For each tip: whether the web holds it. */
  held: boolean[]
}

type V = [number, number, number]
/** Cells are this much taller than wide, so few strands lie flat. */
const TALL = 1.7
/** Most cells to work out; bigger jobs get wider cells. */
const MOST = 2600
/** How far a seed may stray from its place, as a share of the lattice cube. */
const STRAY = 0.2
/** Joining a strand that can take one more tip as it is costs this much of a new strand. */
const SHARED = 0.08
/** Strands are this much stronger than all the tips they carry, so it's always a tip that lets go. */
const STRONGER = 1.3
/** The flattest a strand may lie and still carry something (sine). */
const CARRY = 0.36

// Lattice axes tilted so none of the strand directions of the even foam is level.
const N: V = [0, 1 / Math.sqrt(5), 2 / Math.sqrt(5)]
const U: V = [1, 0, 0]
const W: V = [0, 2 / Math.sqrt(5), -1 / Math.sqrt(5)]
const toLattice = (x: number, y: number, z: number): V => [U[0] * x + U[1] * y + U[2] * z, W[0] * x + W[1] * y + W[2] * z, N[0] * x + N[1] * y + N[2] * z]
/** Lattice direction (0, 1, 2) points up. */
const fromLattice = (a: number, b: number, c: number): V => [U[0] * a + W[0] * b + N[0] * c, U[1] * a + W[1] * b + N[1] * c, U[2] * a + W[2] * b + N[2] * c]

/** Repeatable noise, −0.5…0.5. */
function noise(i: number, j: number, k: number, n: number) {
  let h = (Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(k, 2147483629) ^ Math.imul(n, 1274126177)) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h = Math.imul(h ^ (h >>> 16), 0x5bd1e995)
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296 - 0.5
}

/** Cuts a convex solid (a list of faces) to the side of the plane that holds the origin. */
function clip(faces: V[][], n: V, d: number): V[][] {
  const side = (p: V) => p[0] * n[0] + p[1] * n[1] + p[2] * n[2] - d
  if (!faces.some((f) => f.some((p) => side(p) > 1e-9))) return faces
  const out: V[][] = []
  const cut: V[] = []
  for (const f of faces) {
    const g: V[] = []
    for (let i = 0; i < f.length; i++) {
      const a = f[i]!, b = f[(i + 1) % f.length]!
      const sa = side(a), sb = side(b)
      if (sa <= 0) g.push(a)
      if (sa <= 0 !== sb <= 0) {
        const t = sa / (sa - sb)
        const p: V = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
        g.push(p)
        cut.push(p)
      }
    }
    if (g.length > 2) out.push(g)
  }
  if (cut.length > 2) {
    const c: V = [0, 0, 0]
    for (const p of cut) for (let k = 0; k < 3; k++) c[k]! += p[k]! / cut.length
    const u: V = Math.abs(n[0]) < 0.7 ? [0, n[2], -n[1]] : [-n[2], 0, n[0]]
    const l = Math.hypot(...u)
    for (let k = 0; k < 3; k++) u[k]! /= l
    const w: V = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]]
    const at = (p: V) => Math.atan2((p[0] - c[0]) * w[0] + (p[1] - c[1]) * w[1] + (p[2] - c[2]) * w[2], (p[0] - c[0]) * u[0] + (p[1] - c[1]) * u[1] + (p[2] - c[2]) * u[2])
    const ring = cut.map((p) => ({ p, a: at(p) })).sort((m, q) => m.a - q.a)
    // Every cut point turns up twice (once from each face beside it).
    const face = ring.filter((q, i) => i === 0 || Math.hypot(q.p[0] - ring[i - 1]!.p[0], q.p[1] - ring[i - 1]!.p[1], q.p[2] - ring[i - 1]!.p[2]) > 1e-7).map((q) => q.p)
    if (face.length > 2) out.push(face)
  }
  return out
}

interface Node extends P3 {
  to: Set<number>
  /** Can stand: a foot fits, or a lower node that stands carries it. */
  stands: boolean
  foot: boolean
  /** In the finished web. */
  kept: boolean
  /** The node that carries it, −1 for a foot. */
  down: number
  /** Contact area of the tips that stand on it, as r² summed. */
  load: number
  /** How many tips that is, and how hard they pull together (N). */
  count: number
  pull: number
}

const steep = (a: P3, b: P3) => (a.z - b.z) / (Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) || 1)
const dist = (a: P3, b: P3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)

export function voronoiWeb(tips: WebTip[], o: WebOptions): Web {
  if (!tips.length) return { strands: [], feet: [], held: [] }
  let cell = Math.max(2.5, o.cell)
  // ---- Where the web may grow: under the tips, spreading a little towards the raft ----
  const GRID = 6
  const square = (i: number, j: number) => i * 65536 + j
  const grid = new Map<number, WebTip[]>()
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z1 = -Infinity
  for (const t of tips) {
    const k = square(Math.floor(t.x / GRID), Math.floor(t.y / GRID))
    const list = grid.get(k)
    if (list) list.push(t)
    else grid.set(k, [t])
    x0 = Math.min(x0, t.x)
    x1 = Math.max(x1, t.x)
    y0 = Math.min(y0, t.y)
    y1 = Math.max(y1, t.y)
    z1 = Math.max(z1, t.z)
  }
  const under = (x: number, y: number, z: number, slack: number) => {
    const g = Math.ceil((cell * 1.4 + slack) / GRID)
    const ci = Math.floor(x / GRID), cj = Math.floor(y / GRID)
    for (let i = -g; i <= g; i++)
      for (let j = -g; j <= g; j++)
        for (const t of grid.get(square(ci + i, cj + j)) ?? []) {
          const dz = t.z - z
          if (dz + slack < cell * 0.2) continue
          const r = Math.min(cell * 1.4, cell * 0.85 + dz * 0.12) + slack
          if ((t.x - x) ** 2 + (t.y - y) ** 2 < r * r) return true
        }
    return false
  }
  // ---- Seeds: a body-centred lattice, shaken ----
  interface Seed {
    p: V
    i: number
    j: number
    k: number
    h: number
  }
  let seeds: Seed[] = []
  let a = 1
  const seedAt = (i: number, j: number, k: number, h: number): V => [
    (i + h / 2 + noise(i, j, k, 1 + h) * 2 * STRAY) * a,
    (j + h / 2 + noise(i, j, k, 3 + h) * 2 * STRAY) * a,
    (k + h / 2 + noise(i, j, k, 5 + h) * 2 * STRAY) * a,
  ]
  for (;;) {
    a = cell * 1.26
    seeds = []
    const lo: V = [Infinity, Infinity, Infinity], hi: V = [-Infinity, -Infinity, -Infinity]
    const m = cell * 2.5
    for (const x of [x0 - m, x1 + m])
      for (const y of [y0 - m, y1 + m])
        for (const z of [o.raft - m, z1 + m]) {
          const q = toLattice(x, y, z / TALL)
          for (let k = 0; k < 3; k++) {
            lo[k] = Math.min(lo[k]!, q[k]!)
            hi[k] = Math.max(hi[k]!, q[k]!)
          }
        }
    scan: for (let i = Math.floor(lo[0] / a); i <= hi[0] / a; i++)
      for (let j = Math.floor(lo[1] / a); j <= hi[1] / a; j++)
        for (let k = Math.floor(lo[2] / a); k <= hi[2] / a; k++)
          for (let h = 0; h < 2; h++) {
            const p = seedAt(i, j, k, h)
            const [x, y, z] = fromLattice(...p)
            if (z * TALL < o.raft - cell * 1.5 || !under(x, y, z * TALL, cell * 0.9)) continue
            seeds.push({ p, i, j, k, h })
            if (seeds.length > MOST) break scan
          }
    if (seeds.length <= MOST) break
    cell *= 1.15
  }
  // ---- Their Voronoi cells, kept as edges ----
  const nodes: Node[] = []
  // Corners closer than a short strand become one, so strands don't crowd.
  const merge = Math.max(cell * 0.3, o.strand * 2)
  const spots = new Map<string, number[]>()
  const at = (v: number) => Math.floor(v / merge)
  const nodeAt = (x: number, y: number, z: number) => {
    let best = -1, least = merge * merge
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (let k = -1; k <= 1; k++)
          for (const n of spots.get(`${at(x) + i},${at(y) + j},${at(z) + k}`) ?? []) {
            const d = (nodes[n]!.x - x) ** 2 + (nodes[n]!.y - y) ** 2 + (nodes[n]!.z - z) ** 2
            if (d < least) {
              least = d
              best = n
            }
          }
    if (best >= 0) return best
    const key = `${at(x)},${at(y)},${at(z)}`
    const list = spots.get(key)
    if (list) list.push(nodes.length)
    else spots.set(key, [nodes.length])
    nodes.push({ x, y, z, to: new Set(), stands: false, foot: false, kept: false, down: -1, load: 0, count: 0, pull: 0 })
    return nodes.length - 1
  }
  const around: Omit<Seed, 'p'>[] = []
  for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) for (let k = -2; k <= 2; k++) for (let h = 0; h < 2; h++) around.push({ i, j, k, h })
  const bottom = o.raft + Math.min(2.5, cell * 0.45)
  const roomy = (n: Node) => n.z >= bottom && under(n.x, n.y, n.z, 0)
  const tried = new Set<number>()
  for (const s of seeds) {
    const rel = around
      .filter((d) => d.i || d.j || d.k || d.h !== s.h)
      .map((d) => {
        const q = seedAt(s.i + d.i, s.j + d.j, s.k + d.k, d.h)
        const v: V = [q[0] - s.p[0], q[1] - s.p[1], q[2] - s.p[2]]
        return { v, l: Math.hypot(...v) }
      })
      .sort((m, n) => m.l - n.l)
    const b = a * 1.6
    const c = (x: number, y: number, z: number): V => [x * b, y * b, z * b]
    let faces: V[][] = [
      [c(-1, -1, -1), c(-1, 1, -1), c(1, 1, -1), c(1, -1, -1)],
      [c(-1, -1, 1), c(1, -1, 1), c(1, 1, 1), c(-1, 1, 1)],
      [c(-1, -1, -1), c(1, -1, -1), c(1, -1, 1), c(-1, -1, 1)],
      [c(-1, 1, -1), c(-1, 1, 1), c(1, 1, 1), c(1, 1, -1)],
      [c(-1, -1, -1), c(-1, -1, 1), c(-1, 1, 1), c(-1, 1, -1)],
      [c(1, -1, -1), c(1, 1, -1), c(1, 1, 1), c(1, -1, 1)],
    ]
    for (const { v, l } of rel) {
      let reach = 0
      for (const f of faces) for (const p of f) reach = Math.max(reach, Math.hypot(p[0], p[1], p[2]))
      if (l > reach * 2) break
      faces = clip(faces, [v[0] / l, v[1] / l, v[2] / l], l / 2)
    }
    for (const f of faces) {
      const ids = f.map((p) => {
        const [x, y, z] = fromLattice(p[0] + s.p[0], p[1] + s.p[1], p[2] + s.p[2])
        return nodeAt(x, y, z * TALL)
      })
      for (let i = 0; i < ids.length; i++) {
        const m = Math.min(ids[i]!, ids[(i + 1) % ids.length]!), n = Math.max(ids[i]!, ids[(i + 1) % ids.length]!)
        if (m === n) continue
        const key = m * 4194304 + n
        if (tried.has(key)) continue
        tried.add(key)
        const A = nodes[m]!, B = nodes[n]!
        if (dist(A, B) > cell * 2.5 || !roomy(A) || !roomy(B) || !o.clear(A, B, o.strand)) continue
        A.to.add(n)
        B.to.add(m)
      }
    }
  }
  // ---- What can stand, from the raft up ----
  const order = nodes.map((_, i) => i).sort((m, n) => nodes[m]!.z - nodes[n]!.z)
  /** Nodes at the bottom stand on feet; so do any the model has cut off from below. */
  const low = bottom + cell * 0.5
  for (const i of order) {
    const n = nodes[i]!
    if (!n.to.size) continue
    const carried = [...n.to].some((j) => nodes[j]!.stands && steep(n, nodes[j]!) > CARRY)
    if (n.z < low || !carried) n.foot = o.column(n.x, n.y, n.z, o.strand * 1.6)
    n.stands = carried || n.foot
  }
  // ---- The cheapest way down from each node, sharing strands already in use ----
  const near = new Map<number, number[]>()
  nodes.forEach((n, i) => {
    if (!n.stands) return
    const k = square(Math.floor(n.x / cell), Math.floor(n.y / cell))
    const list = near.get(k)
    if (list) list.push(i)
    else near.set(k, [i])
  })
  const cost = new Float64Array(nodes.length).fill(Infinity)
  // What a strand needs to be stronger than its tips, as r². A slim one takes a few for nothing.
  const area = (load: number) => Math.max(o.strand * o.strand, load * STRONGER)
  const typical = tips.reduce((n, t) => n + t.tr * t.tr, 0) / tips.length
  const plan = () => {
    for (const i of order) {
      const n = nodes[i]!
      if (!n.stands) continue
      if (n.kept) {
        // Its own way down is set; joining it costs the resin it has to grow by.
        const len = n.down < 0 ? n.z - o.raft : dist(n, nodes[n.down]!)
        cost[i] = len * (SHARED + (area(n.load + typical) - area(n.load)) / area(0)) + (n.down < 0 ? 0 : cost[n.down]!)
        continue
      }
      cost[i] = n.foot ? n.z - o.raft + cell * 0.5 : Infinity
      n.down = -1
      for (const j of n.to) {
        const m = nodes[j]!
        if (!m.stands || steep(n, m) <= CARRY) continue
        // Flat ones carry badly.
        const c = dist(n, m) * (1 + 2 * Math.max(0, 0.65 - steep(n, m))) + cost[j]!
        if (c < cost[i]!) {
          cost[i] = c
          n.down = j
        }
      }
    }
  }
  const on = new Int32Array(tips.length).fill(-1)
  const weigh = (q: number, by: number) => {
    for (let i = on[q]!; i >= 0; i = nodes[i]!.down) {
      const n = nodes[i]!
      n.load = by > 0 ? n.load + tips[q]!.tr ** 2 : n.load - tips[q]!.tr ** 2
      n.count += by
      n.pull += by * tips[q]!.pull
      n.kept = n.count > 0
      if (!n.kept) n.load = n.pull = 0
    }
  }
  const join = (q: number) => {
    const t = tips[q]!
    const found: { i: number; c: number }[] = []
    for (let gx = -2; gx <= 2; gx++)
      for (let gy = -2; gy <= 2; gy++)
        for (const i of near.get(square(Math.floor(t.x / cell) + gx, Math.floor(t.y / cell) + gy)) ?? []) {
          const n = nodes[i]!
          if (!fitsTip(n, t) || t.z - n.z > cell * 2.2) continue
          found.push({ i, c: dist(n, t) * 1.25 + cost[i]! })
        }
    found.sort((m, n) => m.c - n.c)
    for (const f of found.slice(0, 14)) {
      if (!Number.isFinite(f.c) || !reaches(f.i, q)) continue
      on[q] = f.i
      weigh(q, 1)
      break
    }
  }
  const seen = new Map<number, boolean>()
  /** Whether nothing is in the way between a node and a tip. */
  const reaches = (i: number, q: number) => {
    const k = i * 8192 + q
    let ok = seen.get(k)
    if (ok === undefined) seen.set(k, (ok = o.clear(nodes[i]!, tips[q]!, tips[q]!.r * 0.8)))
    return ok
  }
  // Highest first: they have the furthest to go, so the rest can join them.
  const queue = tips.map((_, i) => i).sort((m, n) => tips[n]!.z - tips[m]!.z)
  const BATCH = Math.max(1, Math.ceil(tips.length / 150))
  queue.forEach((q, turn) => {
    if (turn % BATCH === 0) plan()
    join(q)
  })
  // Then each looks again for a cheaper way, now that it can see everyone else's.
  for (let pass = 0; pass < 3; pass++) {
    let moved = false
    queue.forEach((q, turn) => {
      const was = on[q]!
      if (was >= 0) weigh(q, -1)
      on[q] = -1
      if (turn % BATCH === 0) plan()
      join(q)
      // No worse off than before.
      if (on[q]! < 0 && was >= 0) {
        on[q] = was
        weigh(q, 1)
      }
      moved ||= on[q] !== was
    })
    if (!moved) break
  }
  // ---- Joints slide to where the strands that meet there need the least resin ----
  const kids = new Map<number, Set<number>>()
  const held = new Map<number, Set<number>>()
  const within = (map: Map<number, Set<number>>, i: number) => map.get(i) ?? map.set(i, new Set()).get(i)!
  nodes.forEach((n, i) => {
    if (n.kept && n.down >= 0) within(kids, n.down).add(i)
  })
  on.forEach((i, q) => {
    if (i >= 0) within(held, i).add(q)
  })
  const slim = (o.strand * 0.9) ** 2
  const flat = (hi: P3, lo: P3) => 1 + 2 * Math.max(0, 0.65 - steep(hi, lo))
  /** Resin of everything that meets at node i, were it at `p`. */
  const resin = (i: number, p: P3) => {
    const n = nodes[i]!
    let sum = area(n.load) * (n.down < 0 ? p.z - o.raft : dist(p, nodes[n.down]!) * flat(p, nodes[n.down]!))
    for (const c of kids.get(i) ?? []) sum += area(nodes[c]!.load) * dist(nodes[c]!, p) * flat(nodes[c]!, p)
    for (const q of held.get(i) ?? []) sum += slim * dist(tips[q]!, p)
    return sum
  }
  const CARRIES = 0.5
  const fine = (hi: P3, lo: P3, was: number) => steep(hi, lo) >= Math.min(CARRIES, was) - 1e-6
  const allowed = (i: number, p: P3) => {
    const n = nodes[i]!
    if (p.z < Math.min(bottom, n.z)) return false
    if (n.down >= 0 && !fine(p, nodes[n.down]!, steep(n, nodes[n.down]!))) return false
    for (const c of kids.get(i) ?? []) if (!fine(nodes[c]!, p, steep(nodes[c]!, n))) return false
    for (const q of held.get(i) ?? []) if (!fitsTip(p, tips[q]!)) return false
    if (n.down < 0 ? !o.column(p.x, p.y, p.z, o.strand * 1.6) : !o.clear(p, nodes[n.down]!, Math.sqrt(area(n.load)))) return false
    for (const c of kids.get(i) ?? []) if (!o.clear(p, nodes[c]!, Math.sqrt(area(nodes[c]!.load)))) return false
    for (const q of held.get(i) ?? []) if (!o.clear(p, tips[q]!, tips[q]!.r * 0.8)) return false
    return true
  }
  /** Where the pulls of the strands at node i balance (one Weiszfeld step). */
  const balance = (i: number): P3 => {
    const n = nodes[i]!
    let x = 0, y = 0, z = 0, w = 0
    const pull = (p: P3, a: number) => {
      const k = a / Math.max(0.2, dist(n, p))
      x += p.x * k
      y += p.y * k
      z += p.z * k
      w += k
    }
    if (n.down >= 0) pull(nodes[n.down]!, area(n.load))
    else pull({ x: n.x, y: n.y, z: o.raft }, area(n.load))
    // A foot goes along sideways for free.
    const fx = n.down < 0 ? area(n.load) / Math.max(0.2, n.z - o.raft) : 0
    for (const c of kids.get(i) ?? []) pull(nodes[c]!, area(nodes[c]!.load))
    for (const q of held.get(i) ?? []) pull(tips[q]!, slim)
    return w - fx > 1e-9 ? { x: (x - n.x * fx) / (w - fx), y: (y - n.y * fx) / (w - fx), z: z / w } : { x: n.x, y: n.y, z: z / w }
  }
  const kept = order.filter((i) => nodes[i]!.kept)
  let still = new Set<number>()
  for (let sweep = 0; sweep < 14; sweep++) {
    const calm = new Set<number>()
    let far = 0
    for (const i of kept) {
      const n = nodes[i]!
      if (!n.kept) continue
      const around = [...(kids.get(i) ?? []), ...(n.down >= 0 ? [n.down] : [])]
      if (still.has(i) && around.every((j) => still.has(j))) {
        calm.add(i)
        continue
      }
      const to = balance(i)
      const now = resin(i, n)
      let step = 1
      let went = 0
      for (; step > 0.2; step /= 2) {
        const p = { x: n.x + (to.x - n.x) * step, y: n.y + (to.y - n.y) * step, z: n.z + (to.z - n.z) * step }
        if (dist(n, p) < 0.04) break
        if (resin(i, p) > now - 1e-4 || !allowed(i, p)) continue
        went = dist(n, p)
        Object.assign(n, p)
        break
      }
      if (went < 0.04) calm.add(i)
      far = Math.max(far, went)
      // Two joints in one place become one.
      const d = nodes[n.down]
      if (d && dist(n, d) < o.strand * 2.2) {
        const c = [...(kids.get(i) ?? [])], h = [...(held.get(i) ?? [])]
        if (c.every((k) => fine(nodes[k]!, d, CARRY) && o.clear(nodes[k]!, d, Math.sqrt(area(nodes[k]!.load)))) && h.every((q) => fitsTip(d, tips[q]!) && o.clear(d, tips[q]!, tips[q]!.r * 0.8))) {
          for (const k of c) {
            nodes[k]!.down = n.down
            within(kids, n.down).add(k)
          }
          for (const q of h) {
            on[q] = n.down
            within(held, n.down).add(q)
          }
          kids.get(n.down)!.delete(i)
          calm.delete(n.down)
          n.kept = false
        }
      }
    }
    still = calm
    if (far < 0.04) break
  }
  // ---- Braces: only between strands that carry, and only where one would stand free for too long ----
  const thick = (load: number) => Math.sqrt(area(load))
  const links: { i: number; j: number }[] = []
  const tied = new Map<number, number[]>()
  const span = cell * 3.6
  /** Spots a brace can end at: joints, and places along strands between them. */
  interface Spot extends P3 {
    /** The joint, or the upper end of the strand it is on. */
    i: number
    at: boolean
  }
  const places = new Map<number, Spot[]>()
  const put = (q: Spot) => {
    const k = square(Math.floor(q.x / span), Math.floor(q.y / span))
    const list = places.get(k)
    if (list) list.push(q)
    else places.set(k, [q])
  }
  const bear = order.filter((i) => nodes[i]!.kept).sort((m, n) => nodes[m]!.z - nodes[n]!.z)
  for (const i of bear) {
    const n = nodes[i]!
    put({ x: n.x, y: n.y, z: n.z, i, at: true })
    const d = n.down < 0 ? null : nodes[n.down]!
    if (!d) continue
    const parts = Math.floor(dist(n, d) / (cell * 0.3))
    for (let k = 1; k < parts; k++) put({ x: n.x + ((d.x - n.x) * k) / parts, y: n.y + ((d.y - n.y) * k) / parts, z: n.z + ((d.z - n.z) * k) / parts, i, at: false })
  }
  /** Splits the strand below node i at p, making a joint there. */
  const split = (i: number, p: P3) => {
    const n = nodes[i]!
    const m = nodes.length
    nodes.push({ x: p.x, y: p.y, z: p.z, to: new Set(), stands: true, foot: false, kept: true, down: n.down, load: n.load, count: n.count, pull: n.pull })
    within(kids, n.down).delete(i)
    within(kids, n.down).add(m)
    within(kids, m).add(i)
    n.down = m
    bear.push(m)
    return m
  }
  /** How many times its own width a strand may stand free before it wants a brace, and at all. */
  const [slender, most] = o.fill === 'lean' ? [18, 32] : o.fill === 'balanced' ? [9, 24] : [5, 20]
  const ends = (i: number) => [...(kids.get(i) ?? []), ...(tied.get(i) ?? []), ...(nodes[i]!.down >= 0 ? [nodes[i]!.down] : [])]
  const brace = (i: number) => {
    const n = nodes[i]!
    let best: Spot | null = null, least = Infinity
    for (let gx = -1; gx <= 1; gx++)
      for (let gy = -1; gy <= 1; gy++)
        for (const q of places.get(square(Math.floor(n.x / span) + gx, Math.floor(n.y / span) + gy)) ?? []) {
          const m = nodes[q.i]!
          if (q.i === i || n.down === q.i || m.down === i) continue
          // A strand split since is found by its new joint.
          if (!q.at && (m.down < 0 || q.z <= nodes[m.down]!.z + cell * 0.1)) continue
          const d = dist(n, q)
          // Even a brace must rise steeply enough to print.
          if (d > span || d < cell * 0.6 || Math.abs(n.z - q.z) < d * 0.5) continue
          const c = d * (Math.abs(n.z - q.z) < d * 0.6 ? 1.2 : 1) * (tied.has(q.i) && q.at ? 1 : 0.95)
          if (c >= least) continue
          // Alongside a strand that is there already it would close nothing.
          if (ends(i).some((k) => cosine(n, q, nodes[k]!) > 0.8)) continue
          if (q.at ? ends(q.i).some((k) => cosine(q, n, nodes[k]!) > 0.8) : cosine(q, n, m) > 0.8 || cosine(q, n, nodes[m.down]!) > 0.8) continue
          if (n.down < 0 && cosine(n, q, { x: n.x, y: n.y, z: o.raft }) > 0.9) continue
          if (q.at && m.down < 0 && cosine(q, n, { x: m.x, y: m.y, z: o.raft }) > 0.9) continue
          if (!o.clear(n.z < q.z ? n : q, n.z < q.z ? q : n, Math.max(o.strand * 0.8, d / 60))) continue
          least = c
          best = q
        }
    const to = best as Spot | null
    if (!to) return false
    const j = to.at ? to.i : split(to.i, to)
    if (!to.at) put({ ...to, i: j, at: true })
    links.push({ i, j })
    tied.set(i, [...(tied.get(i) ?? []), j])
    tied.set(j, [...(tied.get(j) ?? []), i])
    return true
  }
  const free = new Map<number, number>()
  for (const i of [...bear]) {
    const n = nodes[i]!
    free.set(i, n.down < 0 ? n.z - o.raft : (tied.has(n.down) ? 0 : (free.get(n.down) ?? 0)) + dist(n, nodes[n.down]!))
    if (tied.has(i)) {
      if (o.fill === 'full') brace(i)
    } else if (free.get(i)! > slender * 2 * thick(n.load) && brace(i) && o.fill === 'full') brace(i)
  }
  // ---- How thick: for the pull of its tips, and against swaying, for what stands free above it ----
  bear.sort((m, n) => nodes[n]!.z - nodes[m]!.z)
  const width = new Map<number, number>()
  const above = new Map<number, number>()
  for (const i of bear) {
    const n = nodes[i]!
    let up = 0
    if (!tied.has(i)) {
      for (const c of kids.get(i) ?? []) up = Math.max(up, above.get(c)!)
      for (const q of held.get(i) ?? []) up = Math.max(up, dist(n, tips[q]!))
    }
    const len = up + (n.down < 0 ? n.z - o.raft : dist(n, nodes[n.down]!))
    above.set(i, len)
    let r = thick(n.load)
    const wide = Math.min(2, Math.max(r, len / (2 * most), buckleRadius(n.pull, len)))
    for (const t of [wide, (wide + r) / 2]) {
      if (t <= r) continue
      if (n.down < 0 ? !o.column(n.x, n.y, n.z, t + 0.2) : !o.clear(n, nodes[n.down]!, t)) continue
      r = t
      break
    }
    // A strand doesn't thin out on the way down, unless it is braced there.
    if (!tied.has(i)) for (const c of kids.get(i) ?? []) r = Math.max(r, width.get(c)!)
    width.set(i, r)
  }
  // ---- Strands: each runs on from the raft through its thickest branch up to a tip, as one smooth taper ----
  const strands: Strand[] = []
  const feet: Web['feet'] = []
  const up = (i: number): Bead[] => {
    const out: Bead[] = []
    for (let at = i; ; ) {
      const n = nodes[at]!
      out.push({ x: n.x, y: n.y, z: n.z, r: width.get(at)! })
      let next = -1
      for (const c of kids.get(at) ?? []) if (next < 0 || nodes[c]!.load > nodes[next]!.load) next = c
      for (const c of kids.get(at) ?? []) if (c !== next) strands.push(round([{ x: n.x, y: n.y, z: n.z, r: width.get(c)! }, ...up(c)]))
      const own = [...(held.get(at) ?? [])].sort((p, q) => tips[q]!.z - tips[p]!.z)
      const last = next < 0 ? own.shift() : undefined
      for (const q of own) strands.push(branch(n, tips[q]!, Math.min(width.get(at)!, o.strand * 0.9)))
      if (last !== undefined) out.push(...branch(n, tips[last]!, Math.min(width.get(at)!, o.strand * 0.95)).slice(1))
      if (next < 0) return out
      at = next
    }
  }
  for (const i of bear) {
    const n = nodes[i]!
    if (n.down >= 0) continue
    const r = width.get(i)!
    feet.push({ x: n.x, y: n.y, z: n.z, r })
    strands.push([...postStrand(n, n, o.raft, r, o.flare(r)).slice(0, -1), ...round(up(i))])
  }
  for (const l of links) {
    const a = nodes[l.i]!, b = nodes[l.j]!
    strands.push(straight(a, b, Math.min(Math.max(o.strand * 0.8, dist(a, b) / 60), Math.min(width.get(l.i)!, width.get(l.j)!) * 0.95)))
  }
  return { strands, feet, held: Array.from(on, (i) => i >= 0) }
}

/** The same strand with its corners rounded off. */
function round(s: Strand): Strand {
  const out: Strand = [s[0]!]
  const mix = (a: Bead, b: Bead, t: number): Bead => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t, r: a.r + (b.r - a.r) * t })
  for (let i = 1; i < s.length - 1; i++) {
    const p = s[i]!, a = s[i - 1]!, b = s[i + 1]!
    const da = dist(p, a), db = dist(p, b)
    const cut = Math.min(0.9, da * 0.45, db * 0.45)
    if (cut < 0.15) {
      out.push(p)
      continue
    }
    const from = mix(p, a, cut / da), to = mix(p, b, cut / db)
    out.push(from)
    for (const t of [0.25, 0.5, 0.75]) out.push(mix(mix(from, p, t), mix(p, to, t), t))
    out.push(to)
  }
  if (s.length > 1) out.push(s[s.length - 1]!)
  return out
}

/** How much two ways out of a point go the same way. */
function cosine(p: P3, a: P3, b: P3) {
  return ((a.x - p.x) * (b.x - p.x) + (a.y - p.y) * (b.y - p.y) + (a.z - p.z) * (b.z - p.z)) / (dist(a, p) * dist(b, p) || 1)
}

/** Never flatter than about 48°. */
const fitsTip = (n: P3, t: P3) => t.z - n.z >= Math.max(0.6, Math.hypot(t.x - n.x, t.y - n.y) * 1.1)

/** A straight brace. */
function straight(a: P3, b: P3, r: number): Strand {
  const n = Math.max(2, Math.ceil(dist(a, b)))
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t, r }
  })
}

/** From a node up to a tip, turning to come in from below. */
function branch(a: P3, t: WebTip, r: number): Strand {
  const n = Math.max(6, Math.ceil(dist(a, t) / 0.5))
  const c = { x: (a.x + t.x * 2) / 3, y: (a.y + t.y * 2) / 3, z: (a.z + t.z) / 2 }
  return Array.from({ length: n + 1 }, (_, i) => {
    const k = i / n, u = 1 - k
    return { x: u * u * a.x + 2 * u * k * c.x + k * k * t.x, y: u * u * a.y + 2 * u * k * c.y + k * k * t.y, z: u * u * a.z + 2 * u * k * c.z + k * k * t.z, r: r * u + t.r * k }
  })
}
