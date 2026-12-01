// The Voronoi web: an open foam of rounded cells under a model. Tips share strands on the way down,
// strands are as thick as what they carry needs, and only links that stiffen it are kept, so it holds
// firmly with little resin.

import type { P3, Strand } from './organic.ts'

/** Where a support's tip ends, and how thick it is there. */
export interface WebTip extends P3 {
  r: number
  /** Radius where it touches the model. */
  tr: number
}
/** How much of the foam is kept besides what carries a tip. */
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
const SHARED = 0.2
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
    nodes.push({ x, y, z, to: new Set(), stands: false, foot: false, kept: false, down: -1, load: 0 })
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
  // Highest first: they have the furthest to go, so the rest can join them.
  const queue = tips.map((_, i) => i).sort((m, n) => tips[n]!.z - tips[m]!.z)
  const BATCH = Math.max(1, Math.ceil(tips.length / 150))
  queue.forEach((q, turn) => {
    if (turn % BATCH === 0) plan()
    const t = tips[q]!
    const found: { i: number; c: number }[] = []
    for (let gx = -2; gx <= 2; gx++)
      for (let gy = -2; gy <= 2; gy++)
        for (const i of near.get(square(Math.floor(t.x / cell) + gx, Math.floor(t.y / cell) + gy)) ?? []) {
          const n = nodes[i]!
          const dz = t.z - n.z, d = Math.hypot(t.x - n.x, t.y - n.y)
          // Never flatter than about 48°, and short enough to stay stiff.
          if (dz < Math.max(0.6, d * 1.1) || dz > cell * 2.2) continue
          found.push({ i, c: Math.hypot(d, dz) * 1.25 + cost[i]! })
        }
    found.sort((m, n) => m.c - n.c)
    for (const f of found.slice(0, 14)) {
      if (!Number.isFinite(f.c) || !o.clear(nodes[f.i]!, t, t.r * 0.8)) continue
      on[q] = f.i
      for (let i = f.i; i >= 0; i = nodes[i]!.down) {
        nodes[i]!.kept = true
        nodes[i]!.load += t.tr * t.tr
      }
      break
    }
  })
  // ---- Links that stiffen it ----
  if (o.fill === 'full') for (const n of nodes) n.kept = n.stands

  else if (o.fill === 'balanced') {
    // First the neighbours of what carries, then whatever joins two of those.
    for (let round = 0; round < 3; round++) {
      const now = nodes.map((n) => n.kept)
      for (const n of nodes) if (n.stands && !n.kept && [...n.to].filter((j) => now[j]).length >= (round ? 2 : 1)) n.kept = true
    }
  }
  // Kept ones need something kept below; none may hang loose.
  for (let again = true; again; ) {
    again = false
    for (const i of order) {
      const n = nodes[i]!
      if (!n.kept || n.load > 0) continue
      const links = [...n.to].filter((j) => nodes[j]!.kept)
      n.down = -1
      for (const j of links) if (steep(n, nodes[j]!) > CARRY && (n.down < 0 || steep(n, nodes[j]!) > steep(n, nodes[n.down]!))) n.down = j
      if (links.length < 2 || (n.down < 0 && !n.foot)) {
        n.kept = false
        again = true
      }
    }
  }
  // ---- Strands ----
  const thick = (load: number) => Math.sqrt(area(load))
  const strands: Strand[] = []
  const feet: Web['feet'] = []
  const links: { i: number; j: number; r: number }[] = []
  nodes.forEach((n, i) => {
    if (!n.kept) return
    if (n.down < 0) feet.push({ x: n.x, y: n.y, z: n.z, r: thick(n.load) })
    for (const j of n.to) {
      const m = nodes[j]!
      if (j < i || !m.kept) continue
      links.push({ i, j, r: n.down === j ? thick(n.load) : m.down === i ? thick(m.load) : o.strand * 0.8 })
    }
  })
  // How far strands swell into each node: no more than its slimmest way down allows, so the
  // underside of a joint never hangs lower than the strand it grows from.
  const joint = new Float64Array(nodes.length).fill(Infinity)
  for (const l of links) {
    const swollen = l.r * (1 + Math.min(0.12, (0.05 * dist(nodes[l.i]!, nodes[l.j]!)) / l.r))
    const top = nodes[l.i]!.z > nodes[l.j]!.z ? l.i : l.j
    joint[top] = Math.min(joint[top]!, nodes[top]!.down === l.i || nodes[top]!.down === l.j ? swollen : Infinity)
  }
  for (const l of links) {
    const grow = l.r * (1 + Math.min(0.12, (0.05 * dist(nodes[l.i]!, nodes[l.j]!)) / l.r))
    strands.push(link(nodes[l.i]!, nodes[l.j]!, l.r, Math.max(l.r, Math.min(grow, joint[l.i]!)), Math.max(l.r, Math.min(grow, joint[l.j]!))))
  }
  tips.forEach((t, q) => {
    if (on[q]! >= 0) strands.push(branch(nodes[on[q]!]!, t, o.strand * 0.9, joint[on[q]!]!))
  })
  return { strands, feet, held: Array.from(on, (i) => i >= 0) }
}

/** A strand between two nodes: slim in the middle, swelling into both. */
function link(a: P3, b: P3, r: number, ra: number, rb: number): Strand {
  const n = Math.max(6, Math.ceil(dist(a, b) / 0.5))
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t, r: r + ((t < 0.5 ? ra : rb) - r) * (2 * t - 1) ** 2 }
  })
}

/** From a node up to a tip, turning to come in from below. */
function branch(a: P3, t: WebTip, r: number, most: number): Strand {
  const n = Math.max(6, Math.ceil(dist(a, t) / 0.5))
  const swell = Math.max(0, Math.min(0.12, most / r - 1))
  const c = { x: (a.x + t.x * 2) / 3, y: (a.y + t.y * 2) / 3, z: (a.z + t.z) / 2 }
  return Array.from({ length: n + 1 }, (_, i) => {
    const k = i / n, u = 1 - k
    return { x: u * u * a.x + 2 * u * k * c.x + k * k * t.x, y: u * u * a.y + 2 * u * k * c.y + k * k * t.y, z: u * u * a.z + 2 * u * k * c.z + k * k * t.z, r: Math.max(Math.min(r, t.r), r * (1 - k) + t.r * k) * (1 + swell * u ** 4) }
  })
}
