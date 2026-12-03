// The slime web: the Voronoi web made to look like slime hanging from the plate. Strands
// are thick where they leave the raft and thin out towards the model, braces sag the way a drip would
// (towards the vat as it hangs in the printer), and thin webbing fills the corners where strands part.
// The layout is the Voronoi web's: same joints, same load paths, same clearances.

import type { Bead, P3, Strand } from './organic.ts'

export interface SlimeOptions {
  raft: number
  /** Cell width of the web (mm): sets how far webbing reaches. */
  cell: number
  /** Whether a straight bar fits without touching the model. */
  clear: (a: P3, b: P3, r: number) => boolean
}

/** How much thicker a strand is at the raft than where it would be. */
const SWELL = 1.1
/** How far a brace sags, as a share of its length. */
const SAG = 0.2
/** Webbing: strands across a corner, and how thick each is (mm). */
const WEBS = 6
const FILM = 0.17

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

export function slimeStrands(web: Strand[], o: SlimeOptions): Strand[] {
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
        // Thinner in the middle, like a stretched drop.
        const r = a.r * (1 - 0.3 * Math.sin(Math.PI * t))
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
    const own = walk(s, 0, p0, reach, 1)
    if (!own) continue
    for (const way of [1, -1] as const) {
      const other = walk(out[host]!, hit.i, hit.at, reach, way)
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
  return [...out, ...films]
}
