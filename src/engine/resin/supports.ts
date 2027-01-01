// Automatic supports for resin prints: lifts the model off the plate and grows supports (contact
// tip, post, foot) under every downward-facing area, sharp lower edge and lowest point, standing on
// a raft. Tips meet the surface square on, posts lean around the model to reach the plate, and tall
// ones are braced or merged into trees. Everything is closed triangle solids; the slicer merges overlaps.

import { meltStrands, postStrand, weaveStrands, type OrganicPattern, type Strand, type Weave } from './organic.ts'
import { buckleRadius, SAFETY, sections, tipHolds, tipLoads } from './loads.ts'
import { voronoiWeb, type WebFill } from './web.ts'
import { slimeStrands } from './slime.ts'
import { AIR, Clearance, footOf, settlePins, settleStrands } from './clear.ts'
import { buildRaft, type RaftType } from './rafts.ts'
import { BigMap } from './bigMap.ts'

export interface SupportSettings {
  enabled: boolean
  /** Gap between the plate and the model's lowest point (mm); 0 prints it flat on the plate. */
  lift: number
  /** Distance between support points under flat overhangs (mm). */
  spacing: number
  /** Diameter of the contact tip (mm). */
  tip: number
  /** Surfaces closer than this to horizontal (degrees) get supports. */
  angle: number
  /** Shaft diameter (mm); 0 sizes each shaft by its height. */
  shaft: number
  /** Raft thickness (mm). */
  raft: number
  /**
   * Extra supports, e.g. under islands the last slice found: x, y in the model's coordinates and
   * the height above the model's lowest point (mm).
   */
  extra?: { x: number; y: number; dz: number; z?: number; k?: number }[]
  /** Exactly these supports and no automatic ones (model coordinates; `k` scales the size). Set while editing by hand. */
  fixed?: { x: number; y: number; z: number; k?: number }[]
  /** Spots (model coordinates) to leave without automatic supports, e.g. ones removed by hand. */
  block?: { x: number; y: number; z: number; r: number }[]
  /** Separate pins, trees whose branches share a trunk, or smooth posts woven into an organic lattice. */
  style: 'pins' | 'tree' | 'organic'
  /** Organic: a Voronoi web of rounded cells, or posts woven together. */
  pattern: OrganicPattern
  /** Voronoi web: how much of it to keep, cell width and strand thickness (mm), and how softly joints round off (0-1). */
  webFill: WebFill
  webCell: number
  webStrand: number
  webBlend: number
  /** Voronoi web: a quarter more room between contact points. */
  webFewer: boolean
  /** How closely organic posts are woven together. */
  weave: Weave
  /** How far the tip reaches into the model, and how long it is (mm). */
  depth: number
  tipLength: number
  tipShape: 'cone' | 'ball'
  /** Tips meet the surface square on instead of straight up. */
  follow: boolean
  /** Lean supports around the model to reach the plate rather than stand on it. */
  avoid: boolean
  /** Let supports stand on the model where they can't reach the plate. */
  onModel: boolean
  /** Supports along sharp lower edges. */
  edges: boolean
  /**
   * Starter bump: where the model starts on an edge or a point, a small pip there for the first
   * support to hold, so the first layers start flat. Sanded off after printing.
   */
  starter: boolean
  /**
   * Keep holes and gaps clear: no automatic supports inside narrow holes, slots and gaps (hinge
   * pins, sockets, clearances), where cured supports can't be taken out.
   */
  clearHoles: boolean
  /** Thicker supports under the lowest couple of millimetres, which take the first hard pulls. */
  anchors: boolean
  /** Cross-braces between tall neighbours. */
  brace: boolean
  /** Foot diameter (mm); 0 sizes it from the post. */
  foot: number
  /** After placing, look for islands and support each until none are left. */
  autoIslands: boolean
  raftType: RaftType
  raftMargin: number
  raftSlope: number
  raftBar: number
  raftCell: number
}

export const DEFAULT_SUPPORTS: SupportSettings = {
  enabled: false,
  lift: 5,
  spacing: 3,
  tip: 0.4,
  angle: 45,
  shaft: 0,
  raft: 0.8,
  style: 'pins',
  pattern: 'web',
  webFill: 'balanced',
  webCell: 5.5,
  webStrand: 0.8,
  webBlend: 0.5,
  webFewer: true,
  weave: 'medium',
  depth: 0.15,
  tipLength: 2.2,
  tipShape: 'cone',
  follow: true,
  avoid: true,
  onModel: true,
  edges: true,
  starter: true,
  clearHoles: true,
  anchors: true,
  brace: true,
  foot: 0,
  autoIslands: true,
  raftType: 'waffle',
  raftMargin: 2.5,
  raftSlope: 45,
  raftBar: 1.2,
  raftCell: 5,
}

/**
 * Thickness: how big each support is, from thin ones for miniatures to thick ones for heavy parts.
 * Only the size: how many supports there are is the density, set apart (DENSITY). Post 0 sizes
 * each post by its height; the foot follows the post.
 */
export const SUPPORT_PRESETS = {
  mini: { label: 'Miniature', tip: 0.2, shaft: 0.6, tipLength: 1.6 },
  light: { label: 'Light', tip: 0.3, shaft: 0.8, tipLength: 1.9 },
  medium: { label: 'Medium', tip: 0.4, shaft: 0, tipLength: 2.2 },
  heavy: { label: 'Heavy', tip: 0.6, shaft: 1.4, tipLength: 2.6 },
  extra: { label: 'Extra heavy', tip: 0.8, shaft: 1.8, tipLength: 3 },
} as const

/** Density 1 to 10: how far apart supports are under flat areas (mm). Higher is more supports. */
export const DENSITY = [5, 4.5, 4, 3.5, 3, 2.6, 2.3, 2, 1.75, 1.5] as const

/** Spacing (mm) for a density from 1 to 10. */
export const spacingFor = (level: number): number => DENSITY[Math.min(10, Math.max(1, Math.round(level))) - 1]!

/** The density (1 to 10) nearest to a spacing, so any spacing typed in still shows on the scale. */
export function densityOf(spacing: number): number {
  let best = 0
  for (let i = 1; i < DENSITY.length; i++) if (Math.abs(DENSITY[i]! - spacing) < Math.abs(DENSITY[best]! - spacing)) best = i
  return best + 1
}

export type SupportPreset = keyof typeof SUPPORT_PRESETS

export interface SupportResult {
  /** Model (lifted) plus supports and raft. */
  positions: Float32Array
  /** Supports and raft only, in the same coordinates, for the 3D preview. */
  supports: Float32Array
  count: number
  /** Supports that stand on the model instead of the raft. */
  onModel: number
  /** Spots that wanted a support but had no room for one. */
  missed: number
  /** Where each support touches the model: x, y pairs (so drain holes can keep clear of them). */
  contacts: Float32Array
  /** Every support in the model's own coordinates: x, y, z and size (1 = normal). */
  spots: Float32Array
  /** Supports led another way because they ran into the model, and ones taken out because every way did. */
  moved: number
  cut: number
  /** Where supports stand on the model: x, y, z on the raised model. */
  feet: Float32Array
  /** How far the model was raised (mm). */
  lift: number
  /** The hardest-pulled tip: share of what it holds that the estimated pull takes (0 = not worked out). */
  load: number
  /** Where a starter bump was added (model coordinates), if one was. */
  starter: V3 | null
  /** Spots inside holes and gaps left without supports, so nothing gets trapped (model coordinates). */
  keptClear: Float32Array
  /** Tiny ledges left to print on their own. */
  ledges: number
  /** Overhangs just steeper than the limit, long enough to get supports anyway. */
  longRuns: number
  /** A wide model held up from a small patch under it: better tilted, or held under its overhangs. */
  narrow: boolean
}

const SIDES = 16
const MAX_SUPPORTS = 6000
/** Contact points closer than this (in XY, as a fraction of the spacing) are merged. */
const MERGE = 0.6

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

class Tris {
  data = new Float32Array(1 << 16)
  n = 0
  push(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number) {
    if (this.n + 9 > this.data.length) {
      const g = new Float32Array(this.data.length * 2)
      g.set(this.data)
      this.data = g
    }
    const d = this.data
    let i = this.n
    d[i++] = ax; d[i++] = ay; d[i++] = az
    d[i++] = bx; d[i++] = by; d[i++] = bz
    d[i++] = cx; d[i++] = cy; d[i++] = cz
    this.n = i
  }
  out() {
    return this.data.slice(0, this.n)
  }
}

const COS = Array.from({ length: SIDES + 1 }, (_, i) => Math.cos((i / SIDES) * Math.PI * 2))
const SIN = Array.from({ length: SIDES + 1 }, (_, i) => Math.sin((i / SIDES) * Math.PI * 2))

interface V3 {
  x: number
  y: number
  z: number
}

/** A closed cone piece from `a` (radius ra) to `b` (radius rb), any direction, facing outward. */
function cone(t: Tris, a: V3, ra: number, b: V3, rb: number) {
  let dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z
  const len = Math.hypot(dx, dy, dz)
  if (len < 1e-5) return
  dx /= len
  dy /= len
  dz /= len
  // u and v span the cross-section, with u × v along the cone.
  let ux = 1, uy = 0, uz = 0
  if (Math.hypot(dx, dy) > 1e-6) {
    const k = Math.abs(dz) < 0.9 ? [0, 0, 1] : [0, 1, 0]
    ux = k[1]! * dz - k[2]! * dy
    uy = k[2]! * dx - k[0]! * dz
    uz = k[0]! * dy - k[1]! * dx
    const l = Math.hypot(ux, uy, uz)
    ux /= l
    uy /= l
    uz /= l
  }
  const vx = dy * uz - dz * uy, vy = dz * ux - dx * uz, vz = dx * uy - dy * ux
  for (let i = 0; i < SIDES; i++) {
    const j = (i + 1) % SIDES
    const px0 = ux * COS[i]! + vx * SIN[i]!, py0 = uy * COS[i]! + vy * SIN[i]!, pz0 = uz * COS[i]! + vz * SIN[i]!
    const px1 = ux * COS[j]! + vx * SIN[j]!, py1 = uy * COS[j]! + vy * SIN[j]!, pz1 = uz * COS[j]! + vz * SIN[j]!
    const ax0 = a.x + px0 * ra, ay0 = a.y + py0 * ra, az0 = a.z + pz0 * ra
    const ax1 = a.x + px1 * ra, ay1 = a.y + py1 * ra, az1 = a.z + pz1 * ra
    const bx0 = b.x + px0 * rb, by0 = b.y + py0 * rb, bz0 = b.z + pz0 * rb
    const bx1 = b.x + px1 * rb, by1 = b.y + py1 * rb, bz1 = b.z + pz1 * rb
    t.push(ax0, ay0, az0, ax1, ay1, az1, bx1, by1, bz1)
    t.push(ax0, ay0, az0, bx1, by1, bz1, bx0, by0, bz0)
    t.push(b.x, b.y, b.z, bx0, by0, bz0, bx1, by1, bz1)
    t.push(a.x, a.y, a.z, ax1, ay1, az1, ax0, ay0, az0)
  }
}

/** A closed ball, for joints and ball tips. */
function ball(t: Tris, c: V3, r: number) {
  const R = 8
  const at = (j: number, i: number): [number, number, number] => {
    const ph = (j / R) * Math.PI
    const q = j === 0 || j === R ? 0 : Math.sin(ph)
    return [c.x + r * q * COS[i % SIDES]!, c.y + r * q * SIN[i % SIDES]!, c.z - r * Math.cos(ph)]
  }
  for (let j = 0; j < R; j++)
    for (let i = 0; i < SIDES; i++) {
      const p = at(j, i), q = at(j, i + 1), u = at(j + 1, i + 1), v = at(j + 1, i)
      if (j > 0) t.push(...p, ...q, ...u)
      if (j < R - 1) t.push(...p, ...u, ...v)
    }
}

interface Hit {
  z: number
  /** The triangle crossed (-1: none). */
  t: number
  nx: number
  ny: number
  nz: number
}

/** Buckets triangles by XY so vertical rays only test the ones they can hit. */
class Columns {
  cells: Map<number, number[]> = new Map()
  p: Float32Array
  minX: number
  minY: number
  cell: number
  constructor(p: Float32Array, minX: number, minY: number, cell: number) {
    this.p = p
    this.minX = minX
    this.minY = minY
    this.cell = cell
    const n = p.length / 9
    for (let t = 0; t < n; t++) {
      const o = t * 9
      const x0 = Math.min(p[o]!, p[o + 3]!, p[o + 6]!), x1 = Math.max(p[o]!, p[o + 3]!, p[o + 6]!)
      const y0 = Math.min(p[o + 1]!, p[o + 4]!, p[o + 7]!), y1 = Math.max(p[o + 1]!, p[o + 4]!, p[o + 7]!)
      for (let i = this.ix(x0); i <= this.ix(x1); i++)
        for (let j = this.iy(y0); j <= this.iy(y1); j++) {
          const k = i * 65536 + j
          let a = this.cells.get(k)
          if (!a) this.cells.set(k, (a = []))
          a.push(t)
        }
    }
  }
  ix(x: number) {
    return Math.floor((x - this.minX) / this.cell)
  }
  iy(y: number) {
    return Math.floor((y - this.minY) / this.cell)
  }
  /** Every crossing of the vertical line at (x, y), lowest first: height and the unit face normal. */
  hits(x: number, y: number): Hit[] {
    const p = this.p
    const out: Hit[] = []
    const j = this.iy(y)
    if (j < 0) return out
    for (const t of this.cells.get(this.ix(x) * 65536 + j) ?? []) {
      const o = t * 9
      const ax = p[o]!, ay = p[o + 1]!, az = p[o + 2]!
      const bx = p[o + 3]!, by = p[o + 4]!, bz = p[o + 5]!
      const cx = p[o + 6]!, cy = p[o + 7]!, cz = p[o + 8]!
      const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
      if (Math.abs(d) < 1e-12) continue
      const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / d
      const l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / d
      const l3 = 1 - l1 - l2
      if (l1 < -1e-9 || l2 < -1e-9 || l3 < -1e-9) continue
      const ux = bx - ax, uy = by - ay, uz = bz - az
      const vx = cx - ax, vy = cy - ay, vz = cz - az
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
      const len = Math.hypot(nx, ny, nz) || 1
      out.push({ z: l1 * az + l2 * bz + l3 * cz, t, nx: nx / len, ny: ny / len, nz: nz / len })
    }
    return out.sort((a, b) => a.z - b.z)
  }
}

/** One support: contact c, end of its tip e, top of its post f, and what it stands on (0 = raft). */
interface Pin {
  c: V3
  e: V3
  f: V3
  base: number
  /** Standing on the model at a slant: where its foot touches. */
  g?: V3
  /** Tip and post radius. */
  tr: number
  sr: number
  k: number
  /** The hardest pull on it (N). */
  pull: number
}
interface Post {
  x: number
  y: number
  top: number
  r: number
}

/** A drain hole the supports must keep out of (x, y in the model's coordinates, radius in mm). */
export interface DrainHole {
  x: number
  y: number
  r: number
}

const DOWN: V3 = { x: 0, y: 0, z: -1 }
const ARMS = [1.5, 3, 4.5, 6, 8, 10, 13]

/** Distance between contact points (mm). */
export const spacingOf = (s: SupportSettings) => clamp(s.spacing, 1, 10) * (s.style === 'organic' && s.pattern !== 'woven' && s.webFewer !== false ? 1.25 : 1)

/**
 * Supports for `model`. With `holes`, no pin touches inside a drain hole and a ring of pins holds
 * the floor around each one instead, so cutting the hole leaves nothing hanging.
 */
export function generateSupports(model: Float32Array, s: SupportSettings, holes: DrainHole[] = []): SupportResult {
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity
  for (let i = 0; i < model.length; i += 3) {
    minX = Math.min(minX, model[i]!)
    maxX = Math.max(maxX, model[i]!)
    minY = Math.min(minY, model[i + 1]!)
    maxY = Math.max(maxY, model[i + 1]!)
    minZ = Math.min(minZ, model[i + 2]!)
  }
  const lift = s.lift <= 0 ? 0 : clamp(s.lift, 2, 30)
  const flat = lift === 0
  const spacing = spacingOf(s)
  const tipR = clamp(s.tip, 0.1, 1.5) / 2
  const depth = clamp(s.depth, 0, 1)
  const tipLength = clamp(s.tipLength, 0.5, 8)
  const cosLimit = Math.cos((clamp(s.angle, 10, 80) * Math.PI) / 180)
  // The model hangs `lift` above the plate, so the raft has to stay under it.
  const RAFT = Math.min(clamp(s.raft || 0.8, 0.3, 3), flat ? 1 : lift * 0.6)
  const shaftD = s.shaft > 0 ? clamp(s.shaft, 0.4, 3) : 0
  // Raised model: its lowest point at `lift` above the plate (z = 0).
  const p = new Float32Array(model.length)
  for (let i = 0; i < model.length; i += 3) {
    p[i] = model[i]!
    p[i + 1] = model[i + 1]!
    p[i + 2] = model[i + 2]! - minZ + lift
  }
  // Fine cells for dense meshes, so each ray tests few triangles.
  const area = Math.max(1, (maxX - minX) * (maxY - minY))
  const cols = new Columns(p, minX, minY, clamp(Math.sqrt((area * 60) / (p.length / 9)), 0.4, Math.max(spacing, 2)))

  const pins: Pin[] = []
  const noRoom: V3[] = []

  // ---- Is there room? ----
  /** Whether a vertical post of radius r fits from the plate up to z1. */
  const columnClear = (x: number, y: number, z1: number, r: number) => {
    const g = r + 0.2
    for (const [ox, oy] of [[0, 0], [g, 0], [-g, 0], [0, g], [0, -g]] as const) {
      const h = cols.hits(x + ox, y + oy)[0]
      if (h && h.z < z1) return false
    }
    return true
  }
  const inside = (x: number, y: number, z: number) => {
    let w = 0
    // A hair aside, so a line down the seam of two triangles does not count both.
    for (const h of cols.hits(x + 3.7e-4, y + 2.3e-4)) {
      if (h.z >= z) break
      w += h.nz < 0 ? 1 : h.nz > 0 ? -1 : 0
    }
    return w > 0
  }
  /**
   * Whether a strand from a to b keeps `gap` mm of air to the model all round (above, below and to
   * every side), so it never runs along a curve of the model. Near its ends, where it meets a tip or
   * the web, the gap eases off.
   */
  const AROUND: V3[] = []
  for (const [x, y, z] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1], [1, 1, 1], [1, 1, -1], [1, -1, 1], [1, -1, -1], [-1, 1, 1], [-1, 1, -1], [-1, -1, 1], [-1, -1, -1]] as const) {
    const l = Math.hypot(x, y, z)
    AROUND.push({ x: x / l, y: y / l, z: z / l })
  }
  const gapClear = (a: V3, b: V3, r: number, gap: number) => {
    const len = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)
    const n = Math.max(2, Math.ceil(len / 0.4))
    for (let i = 0; i <= n; i++) {
      const k = i / n
      const x = a.x + (b.x - a.x) * k, y = a.y + (b.y - a.y) * k, z = a.z + (b.z - a.z) * k
      if (inside(x, y, z)) return false
      const g = r + Math.min(gap, Math.min(k, 1 - k) * len * 0.8)
      if (g < 0.05) continue
      for (const d of AROUND) if (inside(x + d.x * g, y + d.y * g, z + d.z * g)) return false
    }
    return true
  }
  /** Whether a straight bar fits, up to the share `upTo` of its length. */
  const barClear = (a: V3, b: V3, r: number, upTo = 1) => {
    const n = Math.max(2, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / 0.5))
    const g = r + 0.15
    for (let i = 0; i <= n; i++) {
      const k = i / n
      if (k > upTo) break
      const x = a.x + (b.x - a.x) * k, y = a.y + (b.y - a.y) * k, z = a.z + (b.z - a.z) * k
      for (const [ox, oy] of [[0, 0], [g, 0], [-g, 0], [0, g], [0, -g]] as const) if (inside(x + ox, y + oy, z)) return false
    }
    return true
  }

  /**
   * The last check before the skin is made: every strand keeps clear of the model by its own radius,
   * plus what melting adds around joints, plus a little air. Only the neck, the last few millimetres
   * into a tip, may come closer; it gets a small blend so it stays a slim neck down to the contact
   * point. Strands that don't fit are slimmed; fine webbing that still doesn't fit is left out.
   */
  const clearOfModel = (all: Strand[], ends: V3[], blend: number): Strand[] => {
    const NECK = 3
    const margin = blend * 1.5 + 0.25
    const isEnd = (p: V3) => ends.some((e) => Math.abs(e.x - p.x) < 1e-3 && Math.abs(e.y - p.y) < 1e-3 && Math.abs(e.z - p.z) < 1e-3)
    const fits = (a: V3, b: V3, r: number) => {
      const len = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)
      const n = Math.max(1, Math.ceil(len / 0.4))
      for (let i = 0; i <= n; i++) {
        const k = i / n
        const x = a.x + (b.x - a.x) * k, y = a.y + (b.y - a.y) * k, z = a.z + (b.z - a.z) * k
        if (inside(x, y, z)) return false
        for (const g of [r * 0.6, r + margin]) for (const d of AROUND) if (inside(x + d.x * g, y + d.y * g, z + d.z * g)) return false
      }
      return true
    }
    const out: Strand[] = []
    for (const st of all) {
      // Where it reaches a tip, if it does: the neck runs from NECK mm before that point on.
      let m = -1
      for (let i = st.length - 1; i >= 0; i--)
        if (isEnd(st[i]!)) {
          m = i
          break
        }
      let cut = 0
      if (m >= 0) {
        let left = NECK
        cut = m
        while (cut > 0 && left > 0) {
          left -= Math.hypot(st[cut]!.x - st[cut - 1]!.x, st[cut]!.y - st[cut - 1]!.y, st[cut]!.z - st[cut - 1]!.z)
          cut--
        }
        const neck: Strand = st.slice(cut)
        neck.blend = 0.08
        out.push(neck)
        if (cut === 0) continue
      }
      const body: Strand = m >= 0 ? st.slice(0, cut + 1) : st.slice()
      body.blend = st.blend
      const fine = body.every((p) => p.r <= 0.25)
      let ok = true
      for (let i = 1; i < body.length && ok; i++) {
        const a = body[i - 1]!, b = body[i]!
        const r = Math.max(a.r, b.r)
        if (fits(a, b, r)) continue
        if (fine) ok = false
        else {
          let k = 0.8
          while (k > 0.2 && Math.max(0.3, r * k) < r && !fits(a, b, Math.max(0.3, r * k))) k -= 0.2
          const to = Math.max(0.3, r * k)
          body[i - 1] = { ...a, r: Math.min(a.r, to) }
          body[i] = { ...b, r: Math.min(b.r, to) }
        }
      }
      if (ok) out.push(body)
    }
    return out
  }

  /** The way down from a contact: straight, around the model, or onto the model; null if there is no room. */
  const route = (c: V3, n: V3, hits: Hit[], anchor: boolean, force: boolean, k = 1): Pin | null => {
    const tr = (anchor ? tipR * 1.4 : tipR) * k
    const room = c.z - RAFT
    if (room < 0.4) return null
    const sr = (shaftD ? Math.max(tr, shaftD / 2) : Math.min(1.1, Math.max(tr * 1.6, 0.45 + room * 0.012))) * (anchor ? 1.2 : 1) * Math.sqrt(k)
    const dirs: V3[] = []
    if (s.follow) {
      const h = Math.hypot(n.x, n.y)
      // Never flatter than 45°, so the tip grows from the layer below.
      if (h > 0.08) dirs.push(h > 0.7071 ? { x: (n.x / h) * 0.7071, y: (n.y / h) * 0.7071, z: -0.7071 } : n)
    }
    dirs.push(DOWN)
    const ends: V3[] = []
    for (const d of dirs) {
      const len = Math.min(tipLength, (room * 0.5) / -d.z)
      const e = { x: c.x + d.x * len, y: c.y + d.y * len, z: c.z + d.z * len }
      if (d !== DOWN && !barClear(e, c, tr, 0.6)) continue
      ends.push(e)
      if (columnClear(e.x, e.y, e.z, sr * 0.8)) return { c, e, f: e, base: 0, tr, sr, k, pull: 0 }
    }
    const first = hits[0]
    const straight = ends[ends.length - 1]!
    const open = !first || first.z >= c.z - 1e-3
    // Feet first where they leave a gap to others, else wherever there is room.
    if (s.avoid) for (const apart of [Math.min(spacing * 0.7, 2.5), 0]) {
      for (const len of ARMS)
        for (const e of ends) {
          if (e.z - len < RAFT + 1 || inside(e.x, e.y, e.z)) continue
          for (let q = 0; q < 16; q++) {
            const a = (q / 16) * Math.PI * 2
            const f = { x: e.x + Math.cos(a) * len, y: e.y + Math.sin(a) * len, z: e.z - len }
            if (apart && pins.some((o) => o.base === 0 && Math.abs(o.f.x - f.x) < apart && Math.abs(o.f.y - f.y) < apart)) continue
            if (columnClear(f.x, f.y, f.z, sr) && gapClear(f, e, sr, 0.8)) return { c, e, f, base: 0, tr, sr, k, pull: 0 }
          }
        }
    }
    // Nothing straight below, only beside: a tight fit is better than a spot with no support.
    if (open) return { c, e: straight, f: straight, base: 0, tr, sr, k, pull: 0 }
    if (!s.onModel) return null
    let below = 0
    for (const h of hits) if (h.z < c.z - 1e-4 && h.nz > 0) below = Math.max(below, h.z)
    const gap = c.z - below
    if (below <= 0 || gap < (force ? 0.15 : 0.8)) return null
    const e = { x: c.x, y: c.y, z: c.z - Math.min(tipLength, gap * 0.4) }
    return { c, e, f: e, base: below, tr, sr: Math.min(sr, Math.max(tr, gap * 0.25)), k, pull: 0 }
  }

  // ---- Where supports go ----
  const near = new Map<number, number[]>()
  const key = (x: number, y: number) => Math.floor(x / spacing) * 65536 + Math.floor(y / spacing)
  const taken = (x: number, y: number, z: number) => {
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (const k of near.get(key(x + i * spacing, y + j * spacing)) ?? []) {
          const q = pins[k]!.c
          if (Math.hypot(q.x - x, q.y - y) < spacing * MERGE && Math.abs(q.z - z) < spacing) return true
        }
    return false
  }
  const inHole = (x: number, y: number) => holes.some((d) => Math.hypot(x - d.x, y - d.y) <= d.r + tipR + 0.3)
  const blocks = s.block ?? []
  const blocked = (x: number, y: number, z: number) => blocks.some((b) => Math.hypot(x - b.x, y - b.y, z - (b.z - minZ + lift)) < b.r)
  // ---- Flat ground for every tip ----
  // A tip on an edge, a ridge or a bump tears a piece of the print off with it. Around each tip a
  // ring as wide as the tip plus a margin has to lie on one plane, so it snaps off cleanly.
  const clearR = tipR + 0.5
  const flatTol = 0.04 + 0.08 * clearR
  const RING: [number, number][] = []
  for (let i = 0; i < 6; i++) RING.push([Math.cos((i * Math.PI) / 3) * tipR, Math.sin((i * Math.PI) / 3) * tipR])
  for (let i = 0; i < 12; i++) RING.push([Math.cos(((i + 0.5) * Math.PI) / 6) * clearR, Math.sin(((i + 0.5) * Math.PI) / 6) * clearR])
  /** The surface facing down through (x, y) nearest height z. */
  const under = (hits: Hit[], z: number, most = Infinity) => {
    let best: Hit | null = null
    for (const h of hits) if (h.nz < -0.05 && Math.abs(h.z - z) <= most && (!best || Math.abs(h.z - z) < Math.abs(best.z - z))) best = h
    return best
  }
  /** How far the ground around a tip at (x, y, z) strays from flat (mm); Infinity at an edge. */
  const unevenAt = (x: number, y: number, h: Hit) => {
    let worst = 0
    for (const [dx, dy] of RING) {
      const want = h.z - (h.nx * dx + h.ny * dy) / h.nz
      const o = under(cols.hits(x + dx, y + dy), want, 0.6)
      if (!o) return Infinity
      worst = Math.max(worst, Math.abs(o.z - want) * -h.nz, (1 - (o.nx * h.nx + o.ny * h.ny + o.nz * h.nz)) * clearR)
      if (worst > flatTol * 3) return worst
    }
    return worst
  }
  /**
   * The flattest spot close to (x, y, z). Spots that must be held (lowest points, islands) only move
   * where the model is barely higher; they stay put if nothing near is flat. Others are left out.
   */
  const settle = (x: number, y: number, z: number, force: boolean): { x: number; y: number; h: Hit; hits: Hit[] } | null => {
    const hits = cols.hits(x, y)
    const h0 = under(hits, z, 0.05)
    const u0 = h0 ? unevenAt(x, y, h0) : Infinity
    if (u0 <= flatTol) return { x, y, h: h0!, hits }
    let rough: { x: number; y: number; h: Hit; hits: Hit[] } | null = h0 && u0 < Infinity ? { x, y, h: h0, hits } : null, roughest = u0
    // A spot that must be held stays under the tip: it only slides within the tip itself.
    const reach = force ? tipR * 0.8 : Math.max(clearR, spacing * 0.35)
    let best: { x: number; y: number; h: Hit; hits: Hit[] } | null = null, score = Infinity
    for (const [ring, n] of [[1 / 3, 8], [2 / 3, 12], [1, 16]] as const)
      for (let i = 0; i < n; i++) {
        const a = ((i + ring) / n) * Math.PI * 2
        const cx = x + Math.cos(a) * reach * ring, cy = y + Math.sin(a) * reach * ring
        if (inHole(cx, cy)) continue
        const hs = cols.hits(cx, cy)
        const h = under(hs, z, force ? 0.06 : reach)
        if (!h || h.nz > -cosLimit * 0.7 || (force ? false : h.z < z - reach) || blocked(cx, cy, h.z)) continue
        const u = unevenAt(cx, cy, h)
        if (u < roughest) (roughest = u), (rough = { x: cx, y: cy, h, hits: hs })
        if (u > flatTol) continue
        const sc = u + Math.hypot(cx - x, cy - y) * 0.01 + Math.abs(h.z - z) * 0.05
        if (sc < score) (score = sc), (best = { x: cx, y: cy, h, hits: hs })
      }
    if (best) return best
    // Nothing flat close by: left out where others hold the area, else the least rough spot.
    if (!force) return rough && !pins.some((q) => Math.hypot(q.c.x - x, q.c.y - y) < spacing * 1.2 && Math.abs(q.c.z - z) < spacing) ? rough : null
    return force && h0 ? { x, y, h: h0, hits } : force ? { x, y, h: { z, t: -1, nx: 0, ny: 0, nz: -1 }, hits } : null
  }

  // ---- Holes and gaps ----
  /** Spots left free because a support there would be shut in. */
  const kept: V3[] = []
  const SHUT = 4
  const COMPASS: [number, number][] = Array.from({ length: 8 }, (_, i) => [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)])
  /** Whether model wall lies within `far` of (x, y, z) going (dx, dy). */
  const wall = (x: number, y: number, z: number, dx: number, dy: number, far: number) => {
    for (let d = 0.4; d <= far; d += 0.4) if (inside(x + dx * d, y + dy * d, z)) return true
    return false
  }
  /**
   * Whether a support would be shut in: along its way down it runs through a narrow hole (walls all
   * round) or, where it stands on the model, between two walls close on both sides (a hinge bore,
   * a slot, the gap between moving parts).
   */
  const trapped = (q: Pin) => {
    const path: V3[] = []
    const seg = (a: V3, b: V3, from = 0) => {
      const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / 1.5))
      for (let i = from; i <= n; i++) path.push({ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n, z: a.z + ((b.z - a.z) * i) / n })
    }
    seg(q.c, q.e, 1)
    seg(q.e, q.f, 1)
    seg(q.f, { x: q.f.x, y: q.f.y, z: Math.max(q.base, lift) }, 1)
    for (const p of path.slice(0, 14)) {
      if (p.z < lift) break
      const hit = COMPASS.map(([dx, dy]) => wall(p.x, p.y, p.z, dx, dy, SHUT))
      if (hit.filter(Boolean).length >= 7) return true
      if (q.base > 0 && p.z - q.base < SHUT * 2 && [0, 1, 2, 3].some((i) => hit[i] && hit[i + 4])) return true
    }
    return false
  }

  /** `must`: a lowest point, which starts in mid-air: held even where nothing near is flat. */
  const add = (x: number, y: number, z: number, n: V3, hits: Hit[], force = false, size = 1, must = false) => {
    if (pins.length >= MAX_SUPPORTS || (flat && z < 0.6)) return
    if (!force && (taken(x, y, z) || inHole(x, y) || blocked(x, y, z))) return
    // Buried in another part of the model (overlapping shells): nothing to hold up.
    if (inside(x, y, z - 0.02)) return
    if (!s.fixed) {
      const at = settle(x, y, z, force || must)
      if (!at) return
      if (at.x !== x || at.y !== y) {
        if (!force && taken(at.x, at.y, at.h.z)) return
        ;({ x, y } = at)
        z = at.h.z
        hits = at.hits
        if (n !== DOWN) n = { x: at.h.nx, y: at.h.ny, z: at.h.nz }
      }
    }
    const pin = route({ x, y, z }, n, hits, s.anchors && !flat && z < lift + 2, force, size)
    if (!pin) {
      noRoom.push({ x, y, z })
      return
    }
    // Inside a hinge hole, a socket or a narrow gap a cured support can't be taken out again.
    if (!force && !must && !s.fixed && s.clearHoles !== false && trapped(pin)) {
      if (!kept.some((o) => Math.hypot(o.x - x, o.y - y, o.z - z) < spacing)) kept.push({ x, y, z })
      return
    }
    const k = key(x, y)
    let a = near.get(k)
    if (!a) near.set(k, (a = []))
    a.push(pins.length)
    pins.push(pin)
  }

  // Edited by hand: these and nothing else.
  for (const e of s.fixed ?? []) {
    const z = e.z - minZ + lift
    const hits = cols.hits(e.x, e.y)
    let best: Hit | null = null
    for (const h of hits) if (h.nz < 0 && Math.abs(h.z - z) < 0.4 && (!best || Math.abs(h.z - z) < Math.abs(best.z - z))) best = h
    add(e.x, e.y, best ? best.z : z, best ? { x: best.nx, y: best.ny, z: best.nz } : DOWN, hits, true, e.k ?? 1)
  }
  const auto = !s.fixed

  // 1. Every lowest point (a vertex with nothing lower around it, e.g. the bottom ring of a tube),
  //    first, so a grid pin near it never stands in for it.
  // In pieces by x, so a plate of detailed models stays under the most one Map can hold.
  const weld = Array.from({ length: 64 }, () => new Map<string, number>())
  const vx: number[] = [], vy: number[] = [], vz: number[] = [], low: number[] = []
  const vid = new Int32Array(p.length / 3)
  for (let v = 0; v < vid.length; v++) {
    const x = p[v * 3]!, y = p[v * 3 + 1]!, z = p[v * 3 + 2]!
    const ix = Math.round(x * 1e3)
    const k = `${ix},${Math.round(y * 1e3)},${Math.round(z * 1e3)}`
    const piece = weld[ix & 63]!
    let id = piece.get(k)
    if (id === undefined) {
      piece.set(k, (id = vx.length))
      vx.push(x)
      vy.push(y)
      vz.push(z)
      low.push(Infinity)
    }
    vid[v] = id
  }
  weld.length = 0
  for (let t = 0; t < vid.length; t += 3)
    for (let v = 0; v < 3; v++)
      for (let u = 0; u < 3; u++) if (u !== v) low[vid[t + v]!] = Math.min(low[vid[t + v]!]!, vz[vid[t + u]!]!)

  // ---- Which overhangs need holding ----
  // A tiny ledge hanging off the model cures fine on its own: a support there only leaves a mark. A
  // long run just steeper than the limit sags as it grows outward, so it is held all the same.
  const TINY = 1.5
  const LONG = Math.max(6, spacing * 2)
  const cosLoose = Math.cos((Math.min(80, clamp(s.angle, 10, 80) + 15) * Math.PI) / 180)
  const nTri = vid.length / 3
  const tn: V3[] = []
  for (let t = 0; t < nTri; t++) tn.push(faceNormal(p, t * 3))
  const links: number[] = []
  {
    const firstOn = new BigMap<number>()
    for (let t = 0; t < nTri; t++) {
      if (tn[t]!.z > -cosLoose) continue
      for (let e = 0; e < 3; e++) {
        const a = vid[t * 3 + e]!, b = vid[t * 3 + ((e + 1) % 3)]!
        if (a === b) continue
        const k = Math.min(a, b) * 67108864 + Math.max(a, b)
        const o = firstOn.get(k)
        if (o === undefined) firstOn.set(k, t)
        else links.push(o, t)
      }
    }
  }
  /** Patches of triangles in `inSet` joined by edges: each triangle's patch. */
  const patches = (inSet: (t: number) => boolean) => {
    const par = new Int32Array(nTri)
    for (let t = 0; t < nTri; t++) par[t] = t
    const find = (x: number) => {
      while (par[x] !== x) x = par[x] = par[par[x]!]!
      return x
    }
    for (let i = 0; i < links.length; i += 2) if (inSet(links[i]!) && inSet(links[i + 1]!)) par[find(links[i]!)] = find(links[i + 1]!)
    const stats = new Map<number, { a: number; run: number; x0: number; x1: number; y0: number; y1: number; z0: number; z1: number; tris: number[] }>()
    for (let t = 0; t < nTri; t++) {
      if (!inSet(t)) continue
      const r = find(t)
      let g = stats.get(r)
      if (!g) stats.set(r, (g = { a: 0, run: 0, x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, z0: Infinity, z1: -Infinity, tris: [] }))
      const o = t * 9
      const ux = p[o + 3]! - p[o]!, uy = p[o + 4]! - p[o + 1]!, vx2 = p[o + 6]! - p[o]!, vy2 = p[o + 7]! - p[o + 1]!
      const flatA = Math.abs(ux * vy2 - uy * vx2) / 2
      const n = tn[t]!
      g.a += flatA
      g.run += flatA * Math.min(20, -n.z / Math.max(0.05, Math.hypot(n.x, n.y)))
      for (let j = 0; j < 9; j += 3) {
        g.x0 = Math.min(g.x0, p[o + j]!)
        g.x1 = Math.max(g.x1, p[o + j]!)
        g.y0 = Math.min(g.y0, p[o + j + 1]!)
        g.y1 = Math.max(g.y1, p[o + j + 1]!)
        g.z0 = Math.min(g.z0, p[o + j + 2]!)
        g.z1 = Math.max(g.z1, p[o + j + 2]!)
      }
      g.tris.push(t)
    }
    return stats
  }
  const tiny = new Uint8Array(nTri), long = new Uint8Array(nTri)
  const tinyV = new Uint8Array(vx.length)
  let ledges = 0, longRuns = 0
  if (auto && !flat) {
    // Tiny: narrow across (area over length), and sticking out of a wall beside it.
    for (const g of patches((t) => tn[t]!.z <= -cosLoose).values()) {
      const across = g.a / Math.max(1e-6, g.x1 - g.x0, g.y1 - g.y0)
      if (across > TINY || g.a <= 0) continue
      let held = false
      for (const t of g.tris.slice(0, 16)) {
        const o = t * 9
        const cx = (p[o]! + p[o + 3]! + p[o + 6]!) / 3, cy = (p[o + 1]! + p[o + 4]! + p[o + 7]!) / 3
        const z0 = Math.min(p[o + 2]!, p[o + 5]!, p[o + 8]!) - 0.3, z1 = Math.max(p[o + 2]!, p[o + 5]!, p[o + 8]!) + 0.3
        // The wall it sticks out of runs on above and below it; another part passing underneath doesn't.
        for (const d of [0.6, 1.2, TINY + 0.8]) {
          for (const [dx, dy] of COMPASS) if (inside(cx + dx * d, cy + dy * d, z0) && inside(cx + dx * d, cy + dy * d, z1)) held = true
          if (held) break
        }
        if (held) break
      }
      if (!held) continue
      ledges++
      for (const t of g.tris) {
        tiny[t] = 1
        for (let j = 0; j < 3; j++) tinyV[vid[t * 3 + j]!] = 1
      }
    }
    // Long: how far a run just past the limit reaches out the way it faces. Bands that curve round
    // (under a tube or a ball) face every way and hold themselves up as they go.
    for (const g of patches((t) => tn[t]!.z > -cosLimit && tn[t]!.z <= -cosLoose).values()) {
      if (g.a <= 0 || ((g.z1 - g.z0) * g.run) / g.a < LONG) continue
      let hx = 0, hy = 0
      for (const t of g.tris) {
        const n = tn[t]!, h = Math.hypot(n.x, n.y) || 1
        hx += n.x / h
        hy += n.y / h
      }
      const hl = Math.hypot(hx, hy)
      if (hl < g.tris.length * 0.8) continue
      let lo = Infinity, hi = -Infinity
      for (const t of g.tris)
        for (let j = 0; j < 9; j += 3) {
          const d = (p[t * 9 + j]! * hx + p[t * 9 + j + 1]! * hy) / hl
          lo = Math.min(lo, d)
          hi = Math.max(hi, d)
        }
      if (hi - lo < LONG) continue
      longRuns++
      for (const t of g.tris) long[t] = 1
    }
  }
  // 0. Starter bump: a model that starts on an edge or a point would start as a sliver that warps.
  //    A small pip under that lowest point starts it flat; the first support holds the pip.
  let starter: V3 | null = null
  const BUMP = 0.6
  const bumpR = clearR
  if (s.starter !== false && !flat && vz.length) {
    let k = 0
    for (let i = 1; i < vz.length; i++) if (vz[i]! < vz[k]!) k = i
    const z = vz[k]!
    // Starts on a flat face already (its corner may be the lowest point): no bump needed.
    let x0 = vx[k]!, x1 = x0, y0 = vy[k]!, y1 = y0
    for (let i = 0; i < vz.length; i++)
      if (vz[i]! < z + 0.03) {
        x0 = Math.min(x0, vx[i]!)
        x1 = Math.max(x1, vx[i]!)
        y0 = Math.min(y0, vy[i]!)
        y1 = Math.max(y1, vy[i]!)
      }
    const face = Math.min(x1 - x0, y1 - y0) > bumpR * 3
    // Along a bottom edge (a round base lying down), the middle of it.
    for (let i = 0; i < vz.length; i++)
      if (vz[i]! < z + 0.03 && Math.hypot(vx[i]! - (x0 + x1) / 2, vy[i]! - (y0 + y1) / 2) < Math.hypot(vx[k]! - (x0 + x1) / 2, vy[k]! - (y0 + y1) / 2)) k = i
    let x = vx[k]!, y = vy[k]!
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2
    if (under(cols.hits(mx, my), z, 0.03)) (x = mx), (y = my)
    // A point or a line starts as a sliver, however smooth it is there.
    if (!face && !inHole(x, y) && z - BUMP - RAFT > 1) {
      starter = { x, y, z: z - BUMP }
      if (auto) add(x, y, z - BUMP, DOWN, cols.hits(x, y), true, 1, true)
    }
  }

  // Lowest of all first: the print starts there, and a higher one close by can't hold that.
  const lows = auto ? vx.map((_, i) => i).filter((i) => low[i]! >= vz[i]! - 1e-4).sort((a, b) => vz[a]! - vz[b]!) : []
  for (const i of lows) {
    const hits = cols.hits(vx[i]!, vy[i]!)
    // The floor of a cavity is a lowest point too, but there is solid under it: nothing to hold up.
    const at = hits.filter((h) => Math.abs(h.z - vz[i]!) < 0.02)
    if (at.length && at.every((h) => h.nz > 0)) continue
    // The corner of a tiny ledge that hangs off the model.
    if (tinyV[i] && pins.length) continue
    // Even on a spot to keep clear: without it the first layers of the model stick to the film.
    add(vx[i]!, vy[i]!, vz[i]!, DOWN, hits, !pins.length && !inHole(vx[i]!, vy[i]!), 1, true)
  }

  // 2. Along sharp edges with the model rising on both sides (the bottom edge of a tilted part).
  if (s.edges && auto) {
    const edges = new BigMap<number>()
    for (let t = 0; t < vid.length; t += 3)
      for (let e = 0; e < 3; e++) {
        const a = vid[t + e]!, b = vid[t + ((e + 1) % 3)]!
        if (a === b) continue
        const k = Math.min(a, b) * 67108864 + Math.max(a, b)
        const other = edges.get(k)
        if (other === undefined) {
          edges.set(k, t)
          continue
        }
        const n1 = faceNormal(p, other), n2 = faceNormal(p, t)
        // Sharper than 20°, facing down, with both faces rising away from the edge.
        if (n1.x * n2.x + n1.y * n2.y + n1.z * n2.z > 0.94 || n1.z + n2.z > -0.1) continue
        const ex = vx[b]! - vx[a]!, ey = vy[b]! - vy[a]!, ez = vz[b]! - vz[a]!
        const len = Math.hypot(ex, ey, ez)
        if (len < 1e-4 || Math.abs(ez) / len > 0.7071) continue
        const rises = (tri: number) => {
          let o = -1
          for (let j = 0; j < 3; j++) if (vid[tri + j] !== a && vid[tri + j] !== b) o = vid[tri + j]!
          if (o < 0) return false
          const px = vx[o]! - vx[a]!, py = vy[o]! - vy[a]!, pz = vz[o]! - vz[a]!
          return pz - (ez * (px * ex + py * ey + pz * ez)) / (len * len) > 1e-4
        }
        if (!rises(other) || !rises(t) || tiny[other / 3] || tiny[t / 3]) continue
        const n = Math.max(1, Math.round(len / (spacing * 0.8)))
        for (let i = 0; i < n; i++) {
          const f = (i + 0.5) / n
          const x = vx[a]! + ex * f, y = vy[a]! + ey * f
          add(x, y, vz[a]! + ez * f, DOWN, cols.hits(x, y))
        }
      }
  }

  // 3. A grid under every surface that faces down steeply enough.
  for (let x = minX + spacing / 2; auto && x < maxX; x += spacing)
    for (let y = minY + spacing / 2; y < maxY; y += spacing) {
      const hits = cols.hits(x, y)
      for (const h of hits) if (h.nz <= -cosLimit ? !tiny[h.t] : long[h.t]) add(x, y, h.z, { x: h.nx, y: h.ny, z: h.nz }, hits)
    }

  // 4. Extra supports asked for (islands): under the downward surface nearest the given height.
  for (const e of s.extra ?? []) {
    // Hand-placed points give the model's own height (z); island points the height above its bottom.
    const want = e.z !== undefined ? e.z - minZ + lift : e.dz + lift
    const hits = cols.hits(e.x, e.y)
    let best: Hit | null = null
    for (const h of hits) if (h.nz < 0 && !inside(e.x, e.y, h.z - 0.02) && (!best || Math.abs(h.z - want) < Math.abs(best.z - want))) best = h
    if (!best || Math.abs(best.z - want) > 2 || inHole(e.x, e.y)) continue
    add(e.x, e.y, best.z, { x: best.nx, y: best.ny, z: best.nz }, hits, true, e.k ?? 1)
  }

  // 5. Drain holes: a ring of pins on the floor around each, since none may touch inside it.
  for (const d of holes) {
    const ring = d.r + tipR + 0.1
    const n = Math.max(6, Math.ceil((2 * Math.PI * ring) / 1))
    for (let k = 0; k < n; k++) {
      const x = d.x + ring * Math.cos((k / n) * 2 * Math.PI)
      const y = d.y + ring * Math.sin((k / n) * 2 * Math.PI)
      const hits = cols.hits(x, y)
      const under = hits.find((h) => h.nz < 0)
      if (under) add(x, y, under.z, DOWN, hits, true)
    }
  }

  // 6. Strong enough? Peeling each layer off the film, and the weight so far, must not snap a tip.
  let load = 0, worst = 0
  if (!flat && pins.length) {
    const slabs = sections(p)
    const weigh = () => {
      // Those standing on the model hold nothing to the plate.
      const held = pins.filter((q) => q.base === 0)
      const { most, at } = tipLoads(held.map((q) => ({ ...q.c, tr: q.tr })), slabs)
      load = 0
      held.forEach((q, i) => {
        q.pull = most[i]!
        const u = q.pull / tipHolds(q.tr)
        if (u <= load) return
        load = u
        worst = at[i]!
      })
    }
    weigh()
    const lost = noRoom.length
    if (auto) {
      // First more tips around those that pull hardest, where there is room between.
      for (let round = 0; round < 2 && load * SAFETY > 1.6; round++) {
        const hard = pins.filter((q) => (q.pull / tipHolds(q.tr)) * SAFETY > 1.2)
        const gap = spacing * (round ? 0.35 : 0.5)
        const had = pins.length
        for (const q of hard)
          for (let a = 0; a < 6; a++) {
            const x = q.c.x + Math.cos((a * Math.PI) / 3) * gap * 1.15, y = q.c.y + Math.sin((a * Math.PI) / 3) * gap * 1.15
            if (inHole(x, y)) continue
            const hits = cols.hits(x, y)
            for (const h of hits) if (h.nz <= -cosLimit && Math.abs(h.z - q.c.z) < spacing && !blocked(x, y, h.z) && !pins.some((o) => Math.hypot(o.c.x - x, o.c.y - y) < gap && Math.abs(o.c.z - h.z) < spacing)) add(x, y, h.z, { x: h.nx, y: h.ny, z: h.nz }, hits, true)
          }
        if (pins.length === had) break
        weigh()
      }
      // Too few overhangs to hang it all from: steeper sides too, the ones that widen the stance most.
      let spots: { x: number; y: number; h: Hit; hits: Hit[] }[] | null = null
      for (let round = 0; round < 60 && load * SAFETY > 2.5; round++) {
        if (!spots) {
          spots = []
          const g = Math.max(1, spacing / 2, Math.sqrt(((maxX - minX) * (maxY - minY)) / 6000))
          for (let y = minY + g / 2; y < maxY; y += g)
            for (let x = minX + g / 2; x < maxX; x += g) {
              if (inHole(x, y)) continue
              const hits = cols.hits(x, y)
              for (const h of hits) if (h.nz <= -0.12 && !blocked(x, y, h.z) && !inside(x, y, h.z - 0.02)) spots.push({ x, y, h, hits })
            }
        }
        // Only those below the height that pulls too hard help; far from every other one helps most.
        const found = spots
          .map((v) => ({ v, d: v.h.z < worst ? Math.min(...pins.map((q) => Math.hypot(q.c.x - v.x, q.c.y - v.y, (q.c.z - v.h.z) / 2))) : 0 }))
          .filter((k) => k.d > spacing * 0.5)
          .sort((a, b) => b.d - a.d)
        if (!found.length) break
        const had = pins.length
        let tried = 0
        for (const { v } of found) {
          if (tried++ >= 40 || pins.length >= had + 4) break
          if (pins.slice(had).some((q) => Math.hypot(q.c.x - v.x, q.c.y - v.y) < spacing)) continue
          add(v.x, v.y, v.h.z, { x: v.h.nx, y: v.h.ny, z: v.h.nz }, v.hits, true)
        }
        if (pins.length === had) break
        weigh()
      }
      noRoom.length = lost
      // Then thicker tips, as far as it takes.
      for (let round = 0; round < 6 && load * SAFETY > 1; round++) {
        for (const q of pins) {
          const u = (q.pull / tipHolds(q.tr)) * SAFETY
          if (u <= 1) continue
          const grow = Math.min(Math.sqrt(u) * 1.02, (tipR * 2.2) / q.tr)
          if (grow <= 1) continue
          q.tr *= grow
          q.sr = Math.max(q.sr, q.tr * 1.2)
          q.k *= grow
        }
        weigh()
      }
    }
    // Posts thick enough not to buckle when the plate pushes down again.
    for (const q of pins) if (q.base === 0) q.sr = Math.min(1.6, Math.max(q.sr, buckleRadius(q.pull, q.e.z - RAFT)))
  }

  // 7. The last look: only tips may touch the model. Supports that run into it are led another way,
  //    else taken out.
  const clearance = new Clearance(p)
  const footR = (r: number) => (s.foot > 0 ? Math.max(r, clamp(s.foot, 0.5, 12) / 2) : r * 2.2)
  let moved = 0
  const cut: V3[] = []
  /** Leaves `keep` as the supports; the rest are spots without one. */
  const only = (keep: Pin[], out: V3[]) => {
    if (!out.length) return
    cut.push(...out)
    noRoom.push(...out)
    pins.splice(0, pins.length, ...keep)
    near.clear()
    pins.forEach((q, i) => {
      const k = key(q.c.x, q.c.y)
      const a = near.get(k)
      if (a) a.push(i)
      else near.set(k, [i])
    })
  }
  {
    const settled = settlePins(clearance, pins, {
      raft: RAFT,
      foot: footR,
      tipLength,
      lean: s.avoid,
      onModel: s.onModel,
      slimmest: (q, top) => Math.max(0.3, q.tr * 1.05, flat ? 0 : buckleRadius(q.pull, top - RAFT)),
    })
    moved = settled.moved
    only(settled.kept, settled.cut)
  }

  // ---- Geometry ----
  const t = new Tris()
  const posts: Post[] = []
  const grounded = pins.filter((q) => q.base === 0)
  const tree = s.style === 'tree' ? growTrees(
    grounded,
    spacing,
    RAFT,
    (x, y, z, r) => columnClear(x, y, z, r) && !clearance.touches({ x, y, z: RAFT }, r, { x, y, z }, r, AIR + 0.08),
    (a, b, r, upTo = 1) => barClear(a, b, r, upTo) && !clearance.touches(a, Math.max(r, (a as V3 & { r?: number }).r ?? r), { x: a.x + (b.x - a.x) * upTo, y: a.y + (b.y - a.y) * upTo, z: a.z + (b.z - a.z) * upTo }, r, AIR + 0.08),
  ) : null
  let left = tree ? tree.left : grounded
  const strands: Strand[] = []
  /** Tips of the supports that melt together, drawn once it is known which still hang on something. */
  const hanging: Pin[] = []
  const melt = (blend: number) => {
    const all = clearOfModel(strands, pins.filter((q) => q.base === 0).map((q) => q.e), blend)
    const got = settleStrands(clearance, all, hanging.map((q) => q.e), RAFT, blend)
    const lost = new Set(hanging.filter((_, i) => !got.held[i]))
    for (const q of hanging) if (!lost.has(q)) tip(t, q, depth, s.tipShape)
    only(pins.filter((q) => !lost.has(q)), [...lost].map((q) => q.c))
    meltStrands(got.strands, RAFT - Math.min(0.1, RAFT / 2), (...v) => t.push(...v), blend)
  }
  if (tree) {
    // One smooth tree: branches melt into limbs and limbs into trunks, with soft forks and flared feet.
    for (const q of tree.held) {
      hanging.push(q)
      // On into the lower half of the tip, so it grows out of its branch without a ridge.
      strands.push([{ ...q.e, r: q.sr }, along(q, 0.25), along(q, 0.5)])
    }
    strands.push(...tree.branches)
    for (const f of tree.roots) {
      posts.push({ x: f.x, y: f.y, top: f.z, r: f.r })
      strands.push(postStrand(f, f, RAFT, f.r, footR(f.r)))
    }
    for (const q of left) {
      posts.push({ x: q.f.x, y: q.f.y, top: q.f.z, r: q.sr })
      hanging.push(q)
      const post = postStrand(q.f, q.e, RAFT, q.sr, footR(q.sr))
      post.push(along(q, 0.25), along(q, 0.5))
      strands.push(post)
    }
    left = []
    melt(0.16)
  } else if (s.style === 'organic') {
    const web = s.pattern !== 'woven'
    const slime = s.pattern === 'slime'
    if (web) {
      // Ones that stand on the model can hang on the web instead.
      const want = pins.filter((q) => q.base === 0 || q.e.z - RAFT > 4)
      // A good millimetre of air between every strand and the model, so none hugs a curve of it.
      const clearOf = (a: V3, b: V3, r: number) => gapClear(a, b, r, 1)
      const strand = clamp(s.webStrand ?? 0.8, 0.4, 3) / 2
      const slim = (q: Pin) => Math.max(q.tr, Math.min(q.sr * 0.8, strand * 1.1))
      const w = voronoiWeb(
        want.map((q) => ({ ...q.e, r: slim(q), tr: q.tr, pull: q.pull })),
        { cell: clamp(s.webCell ?? 5.5, 2.5, 15), strand, fill: s.webFill ?? 'balanced', raft: RAFT, clear: clearOf, column: columnClear, flare: footR },
      )
      if (slime) {
        const g = slimeStrands(w.strands, { raft: RAFT, cell: clamp(s.webCell ?? 5.5, 2.5, 15), clear: clearOf, column: columnClear, feet: w.feet })
        strands.push(...g.strands)
        // The raft reaches out under every anchor line.
        for (const f of g.feet) posts.push({ x: f.x, y: f.y, top: RAFT, r: f.r })
      } else strands.push(...w.strands)
      for (const f of w.feet) posts.push({ x: f.x, y: f.y, top: f.z, r: f.r })
      const hung = new Set(want.filter((_, i) => w.held[i]))
      for (const q of hung) {
        q.base = 0
        q.sr = slim(q)
        hanging.push(q)
        strands.push([{ ...q.e, r: q.sr }, along(q, 0.25), along(q, 0.5)])
      }
      left = left.filter((q) => !hung.has(q))
    }
    for (const q of left) {
      // Woven together they hold each other up, so each can be slimmer.
      q.sr = Math.max(q.tr, q.sr * 0.8, Math.min(1.6, buckleRadius(q.pull, q.f.z - RAFT)))
      posts.push({ x: q.f.x, y: q.f.y, top: q.f.z, r: q.sr })
      hanging.push(q)
      const post = postStrand(q.f, q.e, RAFT, q.sr, footR(q.sr))
      // On into the lower half of the tip, so it grows out of the post without a ridge.
      post.push(along(q, 0.25), along(q, 0.5))
      strands.push(post)
    }
    if (!web) strands.push(...weaveStrands(posts, RAFT, s.weave ?? 'medium', barClear))
    const blend = web ? (slime ? 0.2 : 0.1) + 0.24 * clamp(s.webBlend ?? 0.5, 0, 1) : 0.22
    melt(blend)
  } else for (const q of left) {
    posts.push({ x: q.f.x, y: q.f.y, top: q.f.z, r: q.sr })
    tip(t, q, depth, s.tipShape)
    ball(t, q.e, q.sr * 1.02)
    if (q.f !== q.e) {
      cone(t, q.f, q.sr, q.e, q.sr)
      ball(t, q.f, q.sr * 1.02)
    }
  }
  let onModel = 0
  const feet: number[] = []
  for (const q of pins) {
    if (q.base === 0) continue
    onModel++
    tip(t, q, depth, s.tipShape)
    const { g, foot } = footOf(q)
    const len = Math.hypot(q.e.x - g.x, q.e.y - g.y, q.e.z - g.z) || 1
    const on = (o: V3, by: number): V3 => ({ x: o.x + ((q.e.x - g.x) / len) * by, y: o.y + ((q.e.y - g.y) / len) * by, z: o.z + ((q.e.z - g.z) / len) * by })
    feet.push(g.x, g.y, g.z)
    cone(t, on(foot, -0.02), q.sr, on(q.e, 0.02), q.sr)
    cone(t, on(g, -Math.max(0.1, depth)), q.tr, foot, q.sr)
  }
  if (s.style !== 'organic') for (const q of posts) {
    const foot = Math.min(RAFT + 1.5, RAFT + (q.top - RAFT) * 0.5)
    cone(t, { x: q.x, y: q.y, z: foot - 0.02 }, q.r, { x: q.x, y: q.y, z: q.top + 0.02 }, q.r)
    cone(t, { x: q.x, y: q.y, z: RAFT - Math.min(0.1, RAFT / 2) }, footR(q.r), { x: q.x, y: q.y, z: foot }, q.r)
  }
  if (s.brace && s.style === 'pins') braces(t, posts, RAFT, (a, b, r) => barClear(a, b, r) && !clearance.touches(a, r, b, r))
  // With the model itself on the plate a full raft would run under it, so each support gets its own foot.
  const type = flat ? 'pads' : s.raftType
  buildRaft((...v) => t.push(...v), posts.map((q) => ({ x: q.x, y: q.y, r: Math.max(footR(q.r), type === 'pads' ? 1.5 : 1) })), {
    type,
    thickness: RAFT,
    margin: clamp(s.raftMargin, 0.5, 15),
    slope: s.raftSlope,
    bar: clamp(s.raftBar, 0.4, 5),
    cell: clamp(s.raftCell, 1.5, 25),
  })
  // Wide and flat underneath for the tip, narrower where it runs up into the model.
  if (starter) cone(t, starter, bumpR, { ...starter, z: starter.z + BUMP + 0.4 }, bumpR * 0.7)
  // Spots without room for a support, once each, unless one close by holds them.
  const gaps: V3[] = []
  for (const m of noRoom)
    if (!taken(m.x, m.y, m.z) && !gaps.some((g) => Math.hypot(g.x - m.x, g.y - m.y) < spacing * MERGE && Math.abs(g.z - m.z) < spacing)) gaps.push(m)
  const missed = gaps.length
  // With some taken out, the others pull harder.
  if (cut.length && !flat) {
    const held = pins.filter((q) => q.base === 0)
    const { most } = tipLoads(held.map((q) => ({ ...q.c, tr: q.tr })), sections(p))
    load = held.reduce((u, q, i) => Math.max(u, most[i]! / tipHolds(q.tr)), 0)
  }
  const supports = t.out()
  const positions = new Float32Array(p.length + supports.length)
  positions.set(p)
  positions.set(supports, p.length)
  const contacts = new Float32Array(pins.length * 2)
  const spots = new Float32Array(pins.length * 4)
  pins.forEach((q, i) => {
    contacts[i * 2] = q.c.x
    contacts[i * 2 + 1] = q.c.y
    spots.set([q.c.x, q.c.y, q.c.z + minZ - lift, q.k], i * 4)
  })
  // Held only from a small patch under a much wider model: the long overhangs pull off-centre on it.
  let narrow = false
  const holding = pins.filter((q) => q.base === 0)
  if (!flat && holding.length && (maxX - minX) * (maxY - minY) > 400) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
    for (const q of holding) {
      x0 = Math.min(x0, q.c.x)
      x1 = Math.max(x1, q.c.x)
      y0 = Math.min(y0, q.c.y)
      y1 = Math.max(y1, q.c.y)
    }
    // Along either way across: a wedge standing on its edge is wide one way only.
    narrow = (maxX - minX > 20 && x1 - x0 + spacing < (maxX - minX) * 0.35) || (maxY - minY > 20 && y1 - y0 + spacing < (maxY - minY) * 0.35)
  }
  return { positions, supports, count: pins.length, onModel, missed, moved, cut: cut.length, feet: new Float32Array(feet), lift, contacts, spots, load, ledges, longRuns, narrow, keptClear: new Float32Array(kept.flatMap((k) => [k.x, k.y, k.z + minZ - lift])), starter: starter && { x: starter.x, y: starter.y, z: starter.z + minZ - lift } }
}

function faceNormal(p: Float32Array, v: number): V3 {
  const o = v * 3
  const ux = p[o + 3]! - p[o]!, uy = p[o + 4]! - p[o + 1]!, uz = p[o + 5]! - p[o + 2]!
  const vx = p[o + 6]! - p[o]!, vy = p[o + 7]! - p[o + 1]!, vz = p[o + 8]! - p[o + 2]!
  const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx
  const l = Math.hypot(x, y, z) || 1
  return { x: x / l, y: y / l, z: z / l }
}

/** A bead partway up a tip. */
const along = (q: Pin, k: number) => ({ x: q.e.x + (q.c.x - q.e.x) * k, y: q.e.y + (q.c.y - q.e.y) * k, z: q.e.z + (q.c.z - q.e.z) * k, r: q.sr + (q.tr - q.sr) * k })

/** The contact tip: from the post's end up into the model by `depth`. */
function tip(t: Tris, q: Pin, depth: number, shape: 'cone' | 'ball') {
  const dx = q.c.x - q.e.x, dy = q.c.y - q.e.y, dz = q.c.z - q.e.z
  const l = Math.hypot(dx, dy, dz) || 1
  cone(t, q.e, q.sr, { x: q.c.x + (dx / l) * depth, y: q.c.y + (dy / l) * depth, z: q.c.z + (dz / l) * depth }, q.tr)
  if (shape === 'ball') ball(t, q.c, q.tr * 1.35)
}

type ColumnClear = (x: number, y: number, z1: number, r: number) => boolean
type BarClear = (a: V3, b: V3, r: number, upTo?: number) => boolean

/**
 * Grows trees under the pins: the two nearest branch ends meet at a fork below them, forks pair up
 * again lower down, and so on until trunks reach the raft. Every branch rises at 45° or steeper, so
 * it grows from the layer below. A limb is at least as thick as the branches it carries together,
 * and thick enough not to buckle; pins with no neighbour in reach stay pins.
 */
function growTrees(pins: Pin[], spacing: number, raft: number, columnClear: ColumnClear, barClear: BarClear) {
  interface Node extends V3 {
    r: number
    pull: number
    pin?: Pin
  }
  const reach = Math.max(6, spacing * 3)
  const branches: Strand[] = []
  let active: Node[] = pins.map((q) => ({ ...q.e, r: q.sr, pull: q.pull, pin: q }))
  const merged = new Set<Pin>()
  const below = (n: Node) => {
    // A leaf that can't drop straight down leans its own way, as a pin.
    if (n.pin && !columnClear(n.x, n.y, n.z, n.r)) return false
    return true
  }
  for (let round = 0; round < 40; round++) {
    const cellOf = (v: number) => Math.floor(v / reach)
    const grid = new Map<string, number[]>()
    active.forEach((n, i) => {
      const k = `${cellOf(n.x)},${cellOf(n.y)}`
      if (!grid.has(k)) grid.set(k, [])
      grid.get(k)!.push(i)
    })
    const pairs: { i: number; j: number; d: number }[] = []
    active.forEach((a, i) => {
      if (!below(a)) return
      for (let gx = -1; gx <= 1; gx++)
        for (let gy = -1; gy <= 1; gy++)
          for (const j of grid.get(`${cellOf(a.x) + gx},${cellOf(a.y) + gy}`) ?? []) {
            if (j <= i) continue
            const d = Math.hypot(active[j]!.x - a.x, active[j]!.y - a.y)
            if (d <= reach) pairs.push({ i, j, d: d + Math.abs(active[j]!.z - a.z) * 0.5 })
          }
    })
    pairs.sort((p, q) => p.d - q.d)
    const taken = new Uint8Array(active.length)
    const next: Node[] = []
    let joined = 0
    for (const { i, j } of pairs) {
      if (taken[i] || taken[j]) continue
      const a = active[i]!, b = active[j]!
      if (!below(b)) continue
      // The fork sits nearer the heavier side, low enough for both to come in at 45° or steeper.
      const wa = a.r * a.r, wb = b.r * b.r
      const x = (a.x * wa + b.x * wb) / (wa + wb), y = (a.y * wa + b.y * wb) / (wa + wb)
      const z = Math.min(a.z - Math.hypot(a.x - x, a.y - y) * 1.05, b.z - Math.hypot(b.x - x, b.y - y) * 1.05) - 0.3
      if (z < raft + 2.5) continue
      const pull = a.pull + b.pull
      const r = Math.min(3, Math.max(Math.sqrt(wa + wb) * 1.05, buckleRadius(pull, z - raft)))
      const m: Node = { x, y, z, r, pull }
      if (!columnClear(x, y, z, r) || !barClear(m, a, a.r, 0.9) || !barClear(m, b, b.r, 0.9)) continue
      taken[i] = taken[j] = 1
      for (const n of [a, b]) {
        if (n.pin) merged.add(n.pin)
        branches.push(limb(m, n))
      }
      next.push(m)
      joined++
    }
    active.forEach((n, i) => {
      if (!taken[i]) next.push(n)
    })
    active = next
    if (!joined) break
  }
  // Forks and leaves left at the top of a trunk stand on the raft; untouched pins stay as they were.
  const roots = active.filter((n) => !n.pin).map((n) => ({ x: n.x, y: n.y, z: n.z, r: n.r }))
  const held = pins.filter((q) => merged.has(q))
  return { branches, roots, held, left: pins.filter((q) => !merged.has(q)) }
}

/** A branch from a fork up to what it carries, tapering on the way. */
function limb(m: { x: number; y: number; z: number; r: number }, n: { x: number; y: number; z: number; r: number }): Strand {
  const len = Math.hypot(n.x - m.x, n.y - m.y, n.z - m.z)
  const steps = Math.max(6, Math.ceil(len / 0.5))
  const c = { x: (m.x + n.x) / 2, y: (m.y + n.y) / 2, z: (m.z + n.z) / 2 }
  return Array.from({ length: steps + 1 }, (_, i) => {
    const k = i / steps, u = 1 - k
    const bx = u * u * m.x + 2 * u * k * c.x + k * k * n.x, by = u * u * m.y + 2 * u * k * c.y + k * k * n.y, bz = u * u * m.z + 2 * u * k * c.z + k * k * n.z
    return { x: bx, y: by, z: bz, r: m.r + (n.r - m.r) * Math.sqrt(k) }
  })
}

/** Zigzag braces at 45° between tall neighbouring posts, so they don't sway as the plate lifts. */
function braces(t: Tris, posts: Post[], raft: number, barClear: BarClear) {
  const MAX = 9
  const grid = new Map<string, number[]>()
  const cellOf = (v: number) => Math.floor(v / MAX)
  const tall = (q: Post) => q.top >= raft + 8
  posts.forEach((q, i) => {
    if (!tall(q)) return
    const k = `${cellOf(q.x)},${cellOf(q.y)}`
    const list = grid.get(k)
    if (list) list.push(i)
    else grid.set(k, [i])
  })
  const done = new Set<number>()
  posts.forEach((a, i) => {
    if (!tall(a)) return
    const near: { j: number; d: number }[] = []
    for (let gx = -1; gx <= 1; gx++)
      for (let gy = -1; gy <= 1; gy++)
        for (const j of grid.get(`${cellOf(a.x) + gx},${cellOf(a.y) + gy}`) ?? []) {
          const d = Math.hypot(posts[j]!.x - a.x, posts[j]!.y - a.y)
          if (j !== i && d > 1 && d <= MAX) near.push({ j, d })
        }
    near.sort((m, n) => m.d - n.d)
    for (const { j, d } of near.slice(0, 2)) {
      const k = Math.min(i, j) * posts.length + Math.max(i, j)
      if (done.has(k)) continue
      done.add(k)
      let from = a
      let to = posts[j]!
      const r = Math.max(0.25, Math.min(from.r, to.r) * 0.55)
      const top = Math.min(from.top, to.top) - 0.5
      for (let z = raft + 2; z + d < top; z += d) {
        const lo = { x: from.x, y: from.y, z }, hi = { x: to.x, y: to.y, z: z + d }
        if (barClear(lo, hi, r)) cone(t, lo, r, hi, r)
        ;[from, to] = [to, from]
      }
    }
  })
}
