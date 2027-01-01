// Organic supports: strands of changing thickness melted into one smooth surface, so every joint is
// a soft fillet. Strands go into a sparse distance field, which is then meshed as one closed skin.

export interface P3 {
  x: number
  y: number
  z: number
}
/** A point on a strand and how thick the strand is there. */
export interface Bead extends P3 {
  r: number
}
/** A strand, and optionally its own blend (mm): small on necks, so they stay slim where they meet a tip. */
export type Strand = Bead[] & { blend?: number }
/** A foam of rounded cells, the same foam hanging like slime, or posts with strands woven between them. */
export type OrganicPattern = 'web' | 'slime' | 'woven'
export const PATTERNS: Record<OrganicPattern, string> = { web: 'Voronoi web', slime: 'Slime web', woven: 'Woven posts' }
export type Weave = 'open' | 'medium' | 'dense'
export const WEAVES: Record<Weave, string> = { open: 'Open', medium: 'Medium', dense: 'Dense' }

const B = 16
type V = [number, number, number]
/** Most field points to work through; bigger jobs use a coarser grid. */
const BUDGET = 9e6

interface Block {
  i: number
  j: number
  k: number
  sum: Float32Array
  cur: Float32Array
}

/** e to the power x, by plain sums, so the Blood engine gets exactly the same (melt.blood). */
export function smoothExp(x: number): number {
  let k = Math.floor(x * 1.4426950408889634 + 0.5)
  const r = x - k * 0.6931471805599453
  let p = 1 + r * (1 + r * (0.5 + r * (0.16666666666666666 + r * (0.041666666666666664 + r * (0.008333333333333333 + r * (0.001388888888888889 + r * (0.0001984126984126984 + r * 0.0000248015873015873)))))))
  for (; k > 0; k--) p *= 2
  for (; k < 0; k++) p *= 0.5
  return p
}

/** The natural logarithm of f > 0, the same way. */
export function smoothLog(f: number): number {
  let e = 0
  for (; f > 1.4142135623730951; e++) f *= 0.5
  for (; f < 0.7071067811865476; e--) f *= 2
  const s = (f - 1) / (f + 1), z = s * s
  return e * 0.6931471805599453 + 2 * s * (1 + z * (0.3333333333333333 + z * (0.2 + z * (0.14285714285714285 + z * (0.1111111111111111 + z * 0.09090909090909091)))))
}

export type Push = (...v: [number, number, number, number, number, number, number, number, number]) => void

/** The step of the grid the strands are melted on (mm). */
export function meltStep(strands: Strand[], BLEND: number): number {
  // How far past its skin a strand still has a say (mm).
  const REACH = BLEND * 4.1
  let volume = 0
  for (const s of strands) for (let i = 1; i < s.length; i++) volume += Math.PI * (Math.max(s[i]!.r, s[i - 1]!.r) + REACH) ** 2 * Math.hypot(s[i]!.x - s[i - 1]!.x, s[i]!.y - s[i - 1]!.y, s[i]!.z - s[i - 1]!.z)
  return Math.max(0.22, Math.min(0.6, Math.cbrt(volume / BUDGET)))
}

/** One smooth closed skin around all strands, cut off flat below `floor`. `BLEND`: how softly they melt together (mm). */
export function meltStrands(strands: Strand[], floor: number, push: Push, BLEND = 0.22) {
  const v = meltStep(strands, BLEND)
  const blocks = new Map<number, Block>()
  const keyOf = (i: number, j: number, k: number) => ((i + 4096) * 8192 + (j + 4096)) * 8192 + (k + 4096)
  let last: Block | undefined
  const blockAt = (i: number, j: number, k: number, make: boolean): Block | undefined => {
    if (last && last.i === i && last.j === j && last.k === k) return last
    const key = keyOf(i, j, k)
    let b = blocks.get(key)
    if (!b && make) blocks.set(key, (b = { i, j, k, sum: new Float32Array(B * B * B), cur: new Float32Array(B * B * B).fill(Infinity) }))
    if (b) last = b
    return b
  }
  for (const s of strands) {
    // The strand's own distance first (its pieces don't melt into each other), then blend it in.
    const sb = Math.min(BLEND, s.blend ?? BLEND), reach = sb * 4.1
    const touched = new Map<Block, number[]>()
    for (let q = 1; q < s.length; q++) {
      const a = s[q - 1]!, b = s[q]!
      const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z
      const ll = dx * dx + dy * dy + dz * dz || 1e-9
      const g = Math.max(a.r, b.r) + reach
      const x0 = Math.ceil((Math.min(a.x, b.x) - g) / v), x1 = Math.floor((Math.max(a.x, b.x) + g) / v)
      const y0 = Math.ceil((Math.min(a.y, b.y) - g) / v), y1 = Math.floor((Math.max(a.y, b.y) + g) / v)
      const z0 = Math.ceil((Math.min(a.z, b.z) - g) / v), z1 = Math.floor((Math.max(a.z, b.z) + g) / v)
      for (let k = z0; k <= z1; k++)
        for (let j = y0; j <= y1; j++)
          for (let i = x0; i <= x1; i++) {
            const px = i * v - a.x, py = j * v - a.y, pz = k * v - a.z
            const t = Math.max(0, Math.min(1, (px * dx + py * dy + pz * dz) / ll))
            const qx = px - dx * t, qy = py - dy * t, qz = pz - dz * t
            const d = Math.sqrt(qx * qx + qy * qy + qz * qz) - (a.r + (b.r - a.r) * t)
            if (d > reach) continue
            const bl = blockAt(i >> 4, j >> 4, k >> 4, true)!
            const o = (((k & 15) << 8) | ((j & 15) << 4) | (i & 15)) >>> 0
            const c = bl.cur[o]!
            if (c === Infinity) {
              const list = touched.get(bl)
              if (list) list.push(o)
              else touched.set(bl, [o])
            }
            if (d < c) bl.cur[o] = d
          }
    }
    for (const [bl, list] of touched)
      for (const o of list) {
        // Scaled so a strand alone has its skin where its own blend puts it.
        bl.sum[o]! += smoothExp(-bl.cur[o]! / sb)
        bl.cur[o] = Infinity
      }
  }
  trimLumps()
  // Positive inside, in mm.
  const value = (i: number, j: number, k: number) => {
    const b = blockAt(i >> 4, j >> 4, k >> 4, false)
    const f = b ? b.sum[((k & 15) << 8) | ((j & 15) << 4) | (i & 15)]! : 0
    // A touch above zero below the floor plane keeps the cut crisp.
    return Math.min(f > 1e-6 ? BLEND * smoothLog(f) : -3, k * v - floor)
  }
  /** Takes off lumps under joints that would start in mid-air, layer by layer up to where they join the rest. */
  function trimLumps() {
    const layers = new Map<number, Block[]>()
    for (const b of blocks.values()) {
      const list = layers.get(b.k)
      if (list) list.push(b)
      else layers.set(b.k, [b])
    }
    const S = 65536
    const id = (i: number, j: number) => (i + 32768) * S + (j + 32768)
    // Whatever starts on the floor is held by it.
    const first = Math.ceil(floor / v)
    let below = new Set<number>()
    const top = Math.max(...layers.keys()) * B + B
    for (let k = first; k < top; k++) {
      const here = new Set<number>()
      for (const b of layers.get(k >> 4) ?? [])
        for (let o = (k & 15) << 8, n = 0; n < 256; n++) if (b.sum[o + n]! >= 1) here.add(id(b.i * B + (n & 15), b.j * B + (n >> 4)))
      if (k > first) {
        const seen = new Set<number>()
        for (const q of here) {
          if (seen.has(q)) continue
          const part = [q]
          seen.add(q)
          let held = false
          for (let n = 0; n < part.length; n++) {
            const c = part[n]!
            held ||= below.has(c)
            for (const d of [S, -S, 1, -1]) {
              if (!here.has(c + d) || seen.has(c + d)) continue
              seen.add(c + d)
              part.push(c + d)
            }
          }
          if (held) continue
          for (const c of part) {
            const i = Math.floor(c / S) - 32768, j = (c % S) - 32768
            blockAt(i >> 4, j >> 4, k >> 4, false)!.sum[((k & 15) << 8) | ((j & 15) << 4) | (i & 15)] = 0
            here.delete(c)
          }
        }
      }
      // What reaches out sideways past the layer below starts level, not with a bump hanging lower.
      if (k > first)
        for (const c of here) {
          if (below.has(c)) continue
          let beside = false
          for (const d of [S, -S, 1, -1, S + 1, S - 1, 1 - S, -S - 1]) beside ||= below.has(c + d)
          if (beside) continue
          const i = Math.floor(c / S) - 32768, j = (c % S) - 32768
          const b = blockAt(i >> 4, j >> 4, (k - 1) >> 4, false)
          if (b) b.sum[(((k - 1) & 15) << 8) | ((j & 15) << 4) | (i & 15)] = 0
        }
      below = here
    }
  }
  // Surface nets: one point in every cell the skin passes through, joined across crossing edges.
  const cells = new Map<number, [number, number, number]>()
  const OFF = 100000
  const point = (i: number, j: number, k: number) => {
    const key = ((i + OFF) * 200003 + (j + OFF)) * 40009 + (k + 2000)
    let p = cells.get(key)
    if (p) return p
    const c: number[] = []
    for (let n = 0; n < 8; n++) c.push(value(i + (n & 1), j + ((n >> 1) & 1), k + (n >> 2)))
    let x = 0, y = 0, z = 0, n = 0
    for (let a = 0; a < 8; a++)
      for (let ax = 0; ax < 3; ax++) {
        const b = a | (1 << ax)
        if (b === a || c[a]! > 0 === c[b]! > 0) continue
        const t = c[a]! / (c[a]! - c[b]!)
        x += (a & 1) + (ax === 0 ? t : 0)
        y += ((a >> 1) & 1) + (ax === 1 ? t : 0)
        z += (a >> 2) + (ax === 2 ? t : 0)
        n++
      }
    p = [(i + x / n) * v, (j + y / n) * v, (k + z / n) * v]
    cells.set(key, p)
    return p
  }
  const quads: [V, V, V, V][] = []
  for (const b of [...blocks.values()])
    for (let o = 0; o < B * B * B; o++) {
      const i = b.i * B + (o & 15), j = b.j * B + ((o >> 4) & 15), k = b.k * B + (o >> 8)
      const here = value(i, j, k) > 0
      for (let ax = 0; ax < 3; ax++) {
        const there = value(i + (ax === 0 ? 1 : 0), j + (ax === 1 ? 1 : 0), k + (ax === 2 ? 1 : 0)) > 0
        if (here === there) continue
        // The four cells around this edge, going round it.
        const q: V[] =
          ax === 0
            ? [point(i, j - 1, k - 1), point(i, j, k - 1), point(i, j, k), point(i, j - 1, k)]
            : ax === 1
              ? [point(i - 1, j, k - 1), point(i - 1, j, k), point(i, j, k), point(i, j, k - 1)]
              : [point(i - 1, j - 1, k), point(i, j - 1, k), point(i, j, k), point(i - 1, j, k)]
        quads.push((here ? q : [q[0]!, q[3]!, q[2]!, q[1]!]) as [V, V, V, V])
      }
    }
  // Smoothed (Taubin: in, then back out, so it doesn't shrink), so the grid doesn't show as facets.
  // The flat cut at the floor stays where it is.
  const near = new Map<V, Set<V>>()
  for (const q of quads)
    for (let n = 0; n < 4; n++) {
      const a = q[n]!, b = q[(n + 1) % 4]!
      if (!near.has(a)) near.set(a, new Set())
      if (!near.has(b)) near.set(b, new Set())
      near.get(a)!.add(b)
      near.get(b)!.add(a)
    }
  const pts = [...near.keys()].filter((p) => p[2] > floor + v * 0.75)
  const step = (f: number) => {
    const moved = pts.map((p) => {
      let x = 0, y = 0, z = 0
      const ns = near.get(p)!
      for (const q of ns) [x, y, z] = [x + q[0], y + q[1], z + q[2]]
      return [p[0] + f * (x / ns.size - p[0]), p[1] + f * (y / ns.size - p[1]), p[2] + f * (z / ns.size - p[2])] as V
    })
    pts.forEach((p, n) => {
      p[0] = moved[n]![0]
      p[1] = moved[n]![1]
      p[2] = Math.max(floor + v * 0.5, moved[n]![2])
    })
  }
  for (let n = 0; n < 3; n++) {
    step(0.5)
    step(-0.53)
  }
  for (const [p0, p1, p2, p3] of quads) {
    push(...p0, ...p1, ...p2)
    push(...p0, ...p2, ...p3)
  }
}

/** A post: flared foot, straight up, then bending smoothly through `f` to `e`. */
export function postStrand(f: P3, e: P3, raft: number, r: number, foot: number): Strand {
  const out: Strand = []
  const lean = Math.hypot(e.x - f.x, e.y - f.y, e.z - f.z)
  // The bend starts as far below f as the branch is long, if there is room.
  const bend = lean > 0.01 ? Math.max(raft, f.z - Math.min(lean, (f.z - raft) * 0.5)) : e.z
  const flare = (z: number) => r + Math.max(0, foot - r) * Math.exp(-(z - raft) / Math.max(0.5, foot * 0.55))
  for (let z = raft; z < bend - 0.05; z += z < raft + 4 ? 0.4 : 2) out.push({ x: f.x, y: f.y, z, r: flare(z) })
  out.push({ x: f.x, y: f.y, z: bend, r: flare(bend) })
  if (lean > 0.01) {
    const n = Math.max(6, Math.ceil(lean / 0.6))
    for (let i = 1; i <= n; i++) {
      const t = i / n, u = 1 - t
      const z = u * u * bend + 2 * u * t * f.z + t * t * e.z
      out.push({ x: u * u * f.x + 2 * u * t * f.x + t * t * e.x, y: u * u * f.y + 2 * u * t * f.y + t * t * e.y, z, r: flare(z) })
    }
  }
  return out
}

/** How much higher than wide a woven strand rises: its middle never lies flatter than about 48°. */
const RISE = 1.7

/** A strand that leaves one post along its side, flows across and runs out along the other. */
function flow(a: P3, b: P3, r: number): Strand {
  const n = Math.max(10, Math.ceil((b.z - a.z) / 0.5))
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n
    const s = t * t * (3 - 2 * t)
    return { x: a.x + (b.x - a.x) * s, y: a.y + (b.y - a.y) * s, z: a.z + (b.z - a.z) * t, r: r * (0.85 + 0.75 * Math.abs(2 * t - 1) ** 3) }
  })
}

/** Strands woven between neighbouring posts. */
export function weaveStrands(posts: { x: number; y: number; top: number; r: number }[], raft: number, weave: Weave, clear: (a: P3, b: P3, r: number) => boolean): Strand[] {
  const MAX = 8
  const most = weave === 'dense' ? 5 : weave === 'medium' ? 3 : 2
  const grid = new Map<string, number[]>()
  const cell = (n: number) => Math.floor(n / MAX)
  posts.forEach((q, i) => {
    const k = `${cell(q.x)},${cell(q.y)}`
    const list = grid.get(k)
    if (list) list.push(i)
    else grid.set(k, [i])
  })
  const out: Strand[] = []
  const done = new Set<number>()
  posts.forEach((a, i) => {
    const near: { j: number; d: number }[] = []
    for (let gx = -1; gx <= 1; gx++)
      for (let gy = -1; gy <= 1; gy++)
        for (const j of grid.get(`${cell(a.x) + gx},${cell(a.y) + gy}`) ?? []) {
          const d = Math.hypot(posts[j]!.x - a.x, posts[j]!.y - a.y)
          if (j !== i && d > (a.r + posts[j]!.r) * 1.5 && d <= MAX) near.push({ j, d })
        }
    near.sort((m, n) => m.d - n.d)
    for (const { j, d } of near.slice(0, most)) {
      const k = Math.min(i, j) * posts.length + Math.max(i, j)
      if (done.has(k)) continue
      done.add(k)
      const b = posts[j]!
      const r = Math.max(0.28, Math.min(a.r, b.r) * 0.55)
      const rise = Math.max(4.5, d * RISE)
      const top = Math.min(a.top, b.top) - 0.3
      const step = weave === 'dense' ? rise : weave === 'medium' ? rise * 1.35 : rise * 1.15
      let turn = (i + j) % 2 === 1
      // Start each pair at its own height, so the cells don't line up in rows.
      for (let z = raft + 1 + ((i * 7 + j * 13) % 5) * 0.4; z + rise <= top; z += step) {
        const pairs = weave === 'open' ? [turn ? [b, a] : [a, b]] : [[a, b], [b, a]]
        turn = !turn
        for (const [from, to] of pairs as [typeof a, typeof a][]) {
          const s = flow({ x: from.x, y: from.y, z }, { x: to.x, y: to.y, z: z + rise }, r)
          if (s.every((p, n) => n === 0 || clear(s[n - 1]!, p, r))) out.push(s)
        }
      }
    }
  })
  return out
}
