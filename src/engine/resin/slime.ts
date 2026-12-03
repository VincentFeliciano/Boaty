// The slime web: the Voronoi web made to look like slime hanging from the plate. Strands
// are thick where they leave the raft and thin out towards the model, braces sag the way a drip would
// (towards the vat as it hangs in the printer), and thin webbing fills the corners where strands part.
// The layout is the Voronoi web's: same joints, same load paths, same clearances. Like a web hung
// from a ceiling, each foot spreads into anchor lines across the plate, and fine threads are strung
// between neighbouring strands, so the whole thing closes in around the model like a net.

import type { Bead, P3, Strand } from './organic.ts'

export interface SlimeOptions {
  raft: number
  /** Cell width of the web (mm): sets how far webbing reaches. */
  cell: number
  /** Whether a straight bar fits without touching the model. */
  clear: (a: P3, b: P3, r: number) => boolean
  /** Whether a post fits from the raft up to z. */
  column: (x: number, y: number, z: number, r: number) => boolean
  /** Where the web stands on the raft. */
  feet: { x: number; y: number; z: number; r: number }[]
}

/** How much thicker a strand is at the raft than where it would be. */
const SWELL = 0.5
/** How far a brace sags, as a share of its length. */
const SAG = 0.2
/** Webbing: strands across a corner, and how thick each is (mm). */
const WEBS = 6
const FILM = 0.17
/** Anchor lines from each foot, and how thick a cobweb thread is (mm): thinner ones break up into specks when sliced. */
const ROOTS = 6
const THREAD = 0.22
/** The last stretch of a strand before its tip stays bare (mm): it meets the model like any support. */
const BARE = 3
/** Most cobweb threads in all (each costs melting time). */
const THREADS = 900

const dist = (a: P3, b: P3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
const mix = (a: P3, b: P3, t: number): P3 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t })

/** A brace from the web: straight, the same thickness all along. */
function isBrace(s: Strand) {
  if (s.length < 3) return false
  const a = s[0]!, b = s[s.length - 1]!, l = dist(a, b)
  if (l < 1e-6) return false
  for (const p of s) {
    if (Math.abs(p.r - a.r) > 1e-9) return false
    const t = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y) + (p.z - a.z) * (b.z - a.z)) / (l * l)
    if (dist(p, mix(a, b, t)) > 1e-4) return false
  }
  return true
}

/** The point `d` mm along a strand from bead `i` (+1 up the list, -1 down), or null past its end. */
function walk(s: Strand, i: number, from: P3, d: number, way: 1 | -1): P3 | null {
  let at = from
  for (let k = way > 0 ? i + 1 : i; k >= 0 && k < s.length; k += way) {
    const l = dist(at, s[k]!)
    if (l >= d) return mix(at, s[k]!, d / l)
    d -= l
    at = s[k]!
  }
  return null
}

/** The closest point of a strand to p: segment index and point. */
function nearest(s: Strand, p: P3): { i: number; at: P3; d: number } {
  let best = { i: 0, at: s[0] as P3, d: dist(s[0]!, p) }
  for (let i = 0; i + 1 < s.length; i++) {
    const a = s[i]!, b = s[i + 1]!
    const ab = dist(a, b) ** 2 || 1e-12
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y) + (p.z - a.z) * (b.z - a.z)) / ab))
    const at = mix(a, b, t)
    const d = dist(at, p)
    if (d < best.d) best = { i, at, d }
  }
  return best
}

export function slimeStrands(web: Strand[], o: SlimeOptions): { strands: Strand[]; feet: { x: number; y: number; r: number }[] } {
  const out: Strand[] = []
  // ---- Thick at the plate, thin towards the model ----
  let top = o.raft
  for (const s of web) for (const p of s) top = Math.max(top, p.z)
  const span = Math.max(1, top - o.raft)
  const swell = (p: Bead): number => {
    const f = Math.max(0, Math.min(1, (p.z - o.raft) / span))
    return p.r * (1 + SWELL * (1 - f) ** 2)
  }
  for (const s of web) {
    if (isBrace(s)) {
      // Sags towards the vat, as a drip would hang; stays straight where a sag would touch the model.
      const a = s[0]!, b = s[s.length - 1]!, l = dist(a, b)
      const n = Math.max(6, Math.ceil(l / 0.5))
      const bowed: Strand = Array.from({ length: n + 1 }, (_, i) => {
        const t = i / n
        const p = mix(a, b, t)
        // A bowed brace bends more easily than a straight one: a touch thicker in the middle, like a drop.
        const r = a.r * (1 + 0.15 * Math.sin(Math.PI * t))
        return { ...p, z: p.z + SAG * l * 4 * t * (1 - t), r }
      })
      const fits = bowed.every((p, i) => i === 0 || o.clear(bowed[i - 1]!, p, Math.max(p.r, bowed[i - 1]!.r)))
      out.push(fits ? bowed : s)
      continue
    }
    const thick: Strand = s.map((p) => ({ ...p, r: swell(p) }))
    // Keep the old thickness wherever the fatter one would come near the model.
    for (let i = 1; i < thick.length; i++) {
      const a = thick[i - 1]!, b = thick[i]!
      if (b.r > s[i]!.r + 1e-6 && !o.clear(a, b, Math.max(a.r, b.r))) {
        b.r = s[i]!.r
        a.r = Math.min(a.r, Math.max(s[i - 1]!.r, b.r))
      }
    }
    out.push(thick)
  }
  // ---- Webbing in the corners where a strand leaves another ----
  const reach = Math.max(0.8, Math.min(3, o.cell * 0.4))
  const films: Strand[] = []
  for (let k = 0; k < out.length; k++) {
    const s = out[k]!
    if (s.length < 3) continue
    const p0 = s[0]!
    // The strand it grows out of.
    let host = -1, hit = { i: 0, at: p0 as P3, d: Infinity }
    for (let m = 0; m < out.length; m++) {
      if (m === k) continue
      const h = nearest(out[m]!, p0)
      if (h.d < hit.d) [host, hit] = [m, h]
    }
    if (host < 0 || hit.d > p0.r + 0.8) continue
    // Only low down: near the model the strands stay plain supports.
    let sTop = p0.z
    for (const p of s) sTop = Math.max(sTop, p.z)
    if (p0.z > o.raft + (sTop - o.raft) * 0.55) continue
    const own = walk(s, 0, p0, reach + BARE, 1) && walk(s, 0, p0, reach, 1)
    if (!own) continue
    for (const way of [1, -1] as const) {
      const other = walk(out[host]!, hit.i, hit.at, reach + BARE, way) && walk(out[host]!, hit.i, hit.at, reach, way)
      if (!other) continue
      // Only into corners narrower than a right angle and a bit: wide ones stay open.
      const ux = own.x - hit.at.x, uy = own.y - hit.at.y, uz = own.z - hit.at.z
      const vx = other.x - hit.at.x, vy = other.y - hit.at.y, vz = other.z - hit.at.z
      const cos = (ux * vx + uy * vy + uz * vz) / (Math.hypot(ux, uy, uz) * Math.hypot(vx, vy, vz) || 1)
      if (cos < -0.17 || cos > 0.97) continue
      for (let i = 1; i <= WEBS; i++) {
        const d = (reach * i) / WEBS
        const a = walk(s, 0, p0, d, 1), b = walk(out[host]!, hit.i, hit.at, d, way)
        if (!a || !b) break
        // The free edge curves in towards the joint, like a stretched film.
        const mid = mix(a, b, 0.5)
        const c = mix(mid, hit.at, 0.45 * (i / WEBS) ** 1.5)
        if (!o.clear(a, c, FILM) || !o.clear(c, b, FILM)) break
        const n = Math.max(4, Math.ceil(dist(a, b) / 0.35))
        films.push(
          Array.from({ length: n + 1 }, (_, j) => {
            const t = j / n, u = 1 - t
            return { x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y, z: u * u * a.z + 2 * u * t * c.z + t * t * b.z, r: FILM }
          }),
        )
      }
    }
  }
  // ---- Anchor lines: each foot spreads out across the plate, away from the middle ----
  const feet: { x: number; y: number; r: number }[] = []
  const roots: Strand[] = []
  let cx = 0, cy = 0
  for (const f of o.feet) [cx, cy] = [cx + f.x / o.feet.length, cy + f.y / o.feet.length]
  o.feet.forEach((f, n) => {
    // The trunk standing on this foot, and how tall it gets.
    const trunk = out.find((s) => Math.hypot(s[0]!.x - f.x, s[0]!.y - f.y) < 0.05 && s[0]!.z < o.raft + 0.5)
    if (!trunk) return
    let tall = 0
    for (const p of trunk) tall = Math.max(tall, p.z - o.raft)
    if (tall < 3) return
    // Splits high up and spreads wide: no flatter than about 40°.
    const h = Math.min(20, Math.max(1.5, tall * 0.45))
    const reach = Math.min(h * 1.1, Math.max(o.cell * 1.2, tall * 0.5))
    const r = Math.max(THREAD * 1.7, f.r * 0.4)
    const at = trunk.find((p) => p.z >= o.raft + h) ?? trunk[trunk.length - 1]!
    const top = { x: at.x, y: at.y, z: at.z }
    const away = Math.atan2(f.y - cy, f.x - cx)
    for (let k = 0; k < ROOTS; k++) {
      // Spread round the outside, a little different at every foot.
      const a = away + (k - (ROOTS - 1) / 2) * ((2 * Math.PI) / ROOTS) * 0.9 + 0.3 * Math.sin(n * 2.3 + k)
      const far = reach * (0.75 + 0.25 * Math.abs(Math.sin(n * 1.7 + k * 2.1)))
      const end = { x: f.x + Math.cos(a) * far, y: f.y + Math.sin(a) * far, z: o.raft }
      if (!o.column(end.x, end.y, o.raft + 1.5, r + 0.3)) continue
      // Hangs a little: the line bows towards the vat like a strung thread.
      const c = { ...mix(top, end, 0.5), z: (top.z + end.z) / 2 + h * 0.12 }
      const n2 = Math.max(6, Math.ceil(dist(top, end) / 0.4))
      const line: Strand = Array.from({ length: n2 + 1 }, (_, j) => {
        const t = j / n2, u = 1 - t
        return { x: u * u * top.x + 2 * u * t * c.x + t * t * end.x, y: u * u * top.y + 2 * u * t * c.y + t * t * end.y, z: u * u * top.z + 2 * u * t * c.z + t * t * end.z, r: f.r * 0.7 * u + r * t }
      })
      // Every step of it still climbs, so it never starts in mid-air.
      if (!line.every((p, j) => j === 0 || (p.z <= line[j - 1]!.z + 1e-9 && o.clear(line[j - 1]!, p, p.r)))) continue
      roots.push(line)
      feet.push({ x: end.x, y: end.y, r })
    }
  })
  // ---- Cobweb: fine threads strung between neighbouring strands ----
  const threads: Strand[] = []
  const gap = Math.max(2.5, o.cell * 1.2)
  const step = 0.9
  type Spot = P3 & { s: number }
  const spots: Spot[] = []
  const lines = [...out, ...roots]
  lines.forEach((s, k) => {
    if (k < out.length && isBrace(web[k]!)) return
    // How far each bead is from the strand's tip end.
    const toTip = new Float64Array(s.length)
    for (let i = s.length - 2; i >= 0; i--) toTip[i] = toTip[i + 1]! + dist(s[i]!, s[i + 1]!)
    let left = 0
    for (let i = 1; i < s.length; i++) {
      left += dist(s[i - 1]!, s[i]!)
      if (left < step || s[i]!.z < o.raft + 1 || toTip[i]! < BARE) continue
      left = 0
      spots.push({ x: s[i]!.x, y: s[i]!.y, z: s[i]!.z, s: k })
    }
  })
  const cellOf = (p: P3) => `${Math.floor(p.x / gap)},${Math.floor(p.y / gap)},${Math.floor(p.z / gap)}`
  const grid = new Map<string, Spot[]>()
  for (const p of spots) {
    const key = cellOf(p)
    if (!grid.has(key)) grid.set(key, [])
    grid.get(key)!.push(p)
  }
  const tied = new Set<string>()
  spots.forEach((p, n) => {
    if (threads.length >= THREADS) return
    const [gx, gy, gz] = [Math.floor(p.x / gap), Math.floor(p.y / gap), Math.floor(p.z / gap)]
    // The two nearest spots on other strands, each on a different strand.
    const near: { q: Spot; d: number }[] = []
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (let l = -1; l <= 1; l++)
          for (const q of grid.get(`${gx + i},${gy + j},${gz + l}`) ?? []) {
            if (q.s === p.s) continue
            const d = dist(p, q)
            // Neighbours, not too flat: a thread may lie at most about 35° off level.
            if (d < 0.9 || d > gap || Math.abs(q.z - p.z) > d * 0.6) continue
            const same = near.findIndex((m) => m.q.s === q.s)
            if (same >= 0) {
              if (near[same]!.d > d) near[same] = { q, d }
            } else near.push({ q, d })
          }
    near.sort((a, b) => a.d - b.d)
    // Every other spot throws two threads, the rest one, picked the same way every time.
    const want = Math.abs(Math.sin(n * 12.9898) * 43758.5453) % 1 < 0.5 ? 2 : 1
    for (const { q, d } of near.slice(0, want)) {
      const pair = `${Math.min(p.s, q.s)}:${Math.max(p.s, q.s)}:${Math.floor((p.z + q.z) / 2 / 0.8)}`
      if (tied.has(pair)) continue
      const sag = { ...mix(p, q, 0.5), z: (p.z + q.z) / 2 + d * 0.18 }
      if (!o.clear(p, sag, THREAD) || !o.clear(sag, q, THREAD)) continue
      tied.add(pair)
      const m = Math.max(4, Math.ceil(d / 0.35))
      threads.push(
        Array.from({ length: m + 1 }, (_, j) => {
          const t = j / m, u = 1 - t
          return { x: u * u * p.x + 2 * u * t * sag.x + t * t * q.x, y: u * u * p.y + 2 * u * t * sag.y + t * t * q.y, z: u * u * p.z + 2 * u * t * sag.z + t * t * q.z, r: THREAD }
        }),
      )
    }
  })
  return { strands: [...out, ...films, ...roots, ...threads], feet }
}
