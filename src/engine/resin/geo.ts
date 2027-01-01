// The Blood geometry (blood/geo.blood, compiled to WebAssembly) for the fast engine. Each call
// answers exactly what the TypeScript it stands in for would. Anything unexpected throws, and the
// caller falls back to the original engine.
import { AIR, cubesOf, type Clear } from './clear.ts'
import { GEO_WASM } from './geoWasm.ts'
import { slabGrid, slabList, suctionGrid, type Slab, type Suck } from './loads.ts'
import { meltStep, type Push, type Strand } from './organic.ts'
import { insideGrid, MIN_POCKET, pocketGrid, type InsideGrid, type InsideMesh } from './inside.ts'

interface Exports {
  memory: WebAssembly.Memory
  __wasm_call_ctors?: () => void
  blood_alloc: (bytes: number, align: number) => number
  blood_free: (p: number, bytes: number) => void
  [name: `geo_${string}`]: (...a: number[]) => number
}

/** The calls this app needs from an engine file. A file answers the same number from `geo_api`. */
export const API = 6
const CALLS = ['api', 'grid', 'hits', 'inside', 'column_clear', 'bar_clear', 'gap_clear', 'strand_fits', 'weld', 'normals', 'links', 'ridges', 'sort_order', 'activate', 'cut', 'count_rows', 'sweep', 'encode', 'pixels', 'islands', 'gaps', 'meets', 'weld_at', 'weld_near', 'distinct', 'edges', 'sides', 'tree', 'crossings', 'cast', 'starts', 'spread', 'cubes', 'rod', 'curve', 'pack', 'cells', 'shrink', 'inside_of', 'lattice', 'posts', 'row_starts', 'carve', 'offset', 'both', 'soften', 'gather', 'skin', 'pools', 'pierce', 'melt_room', 'melt_field', 'melt_trim', 'melt_count', 'melt_skin', 'melt_smooth', 'slabs', 'suction']

let module: WebAssembly.Module | null = null
/** Uses an engine file from the Engines folder from now on, or the built-in one. */
export function useCore(core?: Uint8Array) {
  module = null
  if (!core) return
  if (!WebAssembly.validate(core as BufferSource)) throw new Error('This is not an engine file, or it is damaged.')
  const m = new WebAssembly.Module(core as BufferSource)
  // It may only do sums: nothing from the app or the computer is ever handed to it.
  if (WebAssembly.Module.imports(m).length) throw new Error('This engine file asks for access it should not need.')
  const has = new Set(WebAssembly.Module.exports(m).map((e) => e.name))
  const missing = CALLS.filter((c) => !has.has(`geo_${c}`))
  if (missing.length) throw new Error(`This engine file is missing: ${missing.slice(0, 4).join(', ')}.`)
  const api = (new WebAssembly.Instance(m).exports as unknown as Exports).geo_api!()
  if (api !== API) throw new Error(`This engine file is for version ${api} of the engine slot; this app has version ${API}.`)
  module = m
}
function load(): Exports {
  if (!module) {
    const s = atob(GEO_WASM)
    const b = new Uint8Array(s.length)
    for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i)
    module = new WebAssembly.Module(b)
  }
  const x = new WebAssembly.Instance(module).exports as unknown as Exports
  x.__wasm_call_ctors?.()
  return x
}

type Kind = 'f32' | 'f64' | 'i32' | 'u32' | 'u8'
const VIEW = { f32: Float32Array, f64: Float64Array, i32: Int32Array, u32: Uint32Array, u8: Uint8Array }
type View = Float32Array | Float64Array | Int32Array | Uint32Array | Uint8Array

/** One array in Blood's memory. */
class Block {
  at: number
  n: number
  kind: Kind
  private x: Exports
  private bytes: number
  private seen: View | null = null
  constructor(x: Exports, kind: Kind, n: number) {
    this.x = x
    this.kind = kind
    this.n = n
    this.bytes = Math.max(16, n * VIEW[kind].BYTES_PER_ELEMENT)
    this.at = x.blood_alloc(this.bytes, 16) >>> 0
    if (!this.at) throw new Error('Blood ran out of memory')
  }
  /** Made again whenever the memory has grown, which cuts older views loose. */
  get v(): View {
    if (!this.seen || this.seen.buffer !== this.x.memory.buffer) this.seen = new VIEW[this.kind](this.x.memory.buffer, this.at, this.n)
    return this.seen
  }
  free() {
    if (this.at) this.x.blood_free(this.at, this.bytes)
    this.at = 0
    this.seen = null
  }
}
const copy = (x: Exports, kind: Kind, from: ArrayLike<number>) => {
  const b = new Block(x, kind, from.length)
  b.v.set(from)
  return b
}
const power = (n: number) => 2 ** Math.ceil(Math.log2(Math.max(2, n)))

export interface GeoHit {
  z: number
  t: number
  nx: number
  ny: number
  nz: number
}
interface P {
  x: number
  y: number
  z: number
}

/** A model being supported: its points, normals, edges and the vertical-ray tests against it. */
export class Geo {
  private x = load()
  private p: Block
  private g: Block
  private start: Block
  private items: Block
  private out: Block
  private bar: Block
  private round: Block
  private nTri: number

  constructor(p: Float32Array, minX: number, minY: number, cell: number, round: P[]) {
    const x = this.x
    this.nTri = p.length / 9
    this.p = copy(x, 'f32', p)
    let maxX = -Infinity, maxY = -Infinity
    for (let i = 0; i < p.length; i += 3) {
      if (p[i]! > maxX) maxX = p[i]!
      if (p[i + 1]! > maxY) maxY = p[i + 1]!
    }
    const nx = Math.floor((maxX - minX) / cell) + 1, ny = Math.floor((maxY - minY) / cell) + 1
    this.g = copy(x, 'f64', [minX, minY, cell, nx, ny])
    this.start = new Block(x, 'i32', nx * ny + 1)
    const { g, start } = this
    const n = x.geo_grid!(this.p.at, this.p.n, g.at, g.n, start.at, start.n, 0, 0)
    this.items = new Block(x, 'i32', n)
    x.geo_grid!(this.p.at, this.p.n, g.at, g.n, start.at, start.n, this.items.at, n)
    this.out = new Block(x, 'f64', 256 * 5)
    this.bar = new Block(x, 'f64', 9)
    this.round = copy(x, 'f64', round.flatMap((d) => [d.x, d.y, d.z]))
  }

  hits(px: number, py: number): GeoHit[] {
    const { p, g, start, items } = this
    let n = this.x.geo_hits!(p.at, p.n, g.at, g.n, start.at, start.n, items.at, items.n, px, py, this.out.at, this.out.n)
    if (n * 5 > this.out.n) {
      this.out.free()
      this.out = new Block(this.x, 'f64', n * 10)
      n = this.x.geo_hits!(p.at, p.n, g.at, g.n, start.at, start.n, items.at, items.n, px, py, this.out.at, this.out.n)
    }
    const v = this.out.v
    const res: GeoHit[] = []
    for (let i = 0, o = 0; i < n; i++, o += 5) res.push({ z: v[o]!, t: v[o + 1]!, nx: v[o + 2]!, ny: v[o + 3]!, nz: v[o + 4]! })
    return res
  }
  inside(px: number, py: number, pz: number): boolean {
    const { p, g, start, items } = this
    return this.x.geo_inside!(p.at, p.n, g.at, g.n, start.at, start.n, items.at, items.n, px, py, pz) === 1
  }
  columnClear(px: number, py: number, z1: number, r: number): boolean {
    const { p, g, start, items } = this
    return this.x.geo_column_clear!(p.at, p.n, g.at, g.n, start.at, start.n, items.at, items.n, px, py, z1, r) === 1
  }
  private set(...v: number[]) {
    this.bar.v.set(v)
  }
  barClear(a: P, b: P, r: number, upTo: number, n: number): boolean {
    this.set(a.x, a.y, a.z, b.x, b.y, b.z, r, upTo)
    const { p, g, start, items, bar } = this
    return this.x.geo_bar_clear!(p.at, p.n, g.at, g.n, start.at, start.n, items.at, items.n, bar.at, bar.n, n) === 1
  }
  gapClear(a: P, b: P, r: number, gap: number, len: number, n: number): boolean {
    this.set(a.x, a.y, a.z, b.x, b.y, b.z, r, gap, len)
    const { p, g, start, items, bar, round } = this
    return this.x.geo_gap_clear!(p.at, p.n, g.at, g.n, start.at, start.n, items.at, items.n, round.at, round.n, bar.at, bar.n, n) === 1
  }
  strandFits(a: P, b: P, inner: number, outer: number, n: number): boolean {
    this.set(a.x, a.y, a.z, b.x, b.y, b.z, inner, outer)
    const { p, g, start, items, bar, round } = this
    return this.x.geo_strand_fits!(p.at, p.n, g.at, g.n, start.at, start.n, items.at, items.n, round.at, round.n, bar.at, bar.n, n) === 1
  }

  /**
   * Points, normals and edges of the model; `loose` is the steepness that joins overhang patches.
   * Worked out in a memory of its own, freed as it goes, so a plate of many detailed models fits.
   */
  shape(loose: number) {
    // Room for one point per triangle (a closed mesh has about half that). A mesh that needs more
    // stops Blood, which can't be used after that, so it starts again in a fresh one with room for all.
    try {
      return this.shapeWith(loose, Math.max(1, this.nTri))
    } catch {
      return this.shapeWith(loose, this.nTri * 3)
    }
  }
  private shapeWith(loose: number, room: number) {
    const { nTri } = this
    const x = load()
    const p = copy(x, 'f32', this.p.v)
    const vid = new Block(x, 'i32', nTri * 3)
    let table = new Block(x, 'i32', power(nTri * 4.5))
    const v = new Block(x, 'f64', room * 4)
    const n = x.geo_weld!(p.at, p.n, vid.at, vid.n, v.at, v.n, table.at, table.n)
    table.free()
    const tn = new Block(x, 'f64', nTri * 3)
    x.geo_normals!(p.at, p.n, tn.at, tn.n)
    p.free()
    table = new Block(x, 'i32', n + nTri * 9)
    const link = new Block(x, 'i32', nTri * 6)
    const links = (link.v as Int32Array).slice(0, x.geo_links!(vid.at, vid.n, tn.at, tn.n, loose, n, table.at, table.n, link.at, link.n))
    link.free()
    const ridge = new Block(x, 'i32', nTri * 12)
    const nRidge = x.geo_ridges!(vid.at, vid.n, v.at, v.n, tn.at, tn.n, n, table.at, table.n, ridge.at, ridge.n)
    const pts = v.v as Float64Array
    const vx = new Float64Array(n), vy = new Float64Array(n), vz = new Float64Array(n), low = new Float64Array(n)
    for (let i = 0; i < n; i++) (vx[i] = pts[i * 4]!), (vy[i] = pts[i * 4 + 1]!), (vz[i] = pts[i * 4 + 2]!), (low[i] = pts[i * 4 + 3]!)
    return {
      vid: (vid.v as Int32Array).slice(),
      vx, vy, vz, low,
      tn: (tn.v as Float64Array).slice(),
      links,
      ridges: (ridge.v as Int32Array).slice(0, nRidge),
    }
  }
}
export type Shape = ReturnType<Geo['shape']>

/** `Clearance` (clear.ts) in Blood: how close bars come to the model. */
export class BloodClearance implements Clear {
  private x = load()
  private p: Block
  private g: Block
  private start: Block
  private items: Block
  private seen: Block
  constructor(p: Float32Array) {
    const x = this.x
    const { lo, cell, n } = cubesOf(p)
    const P = (this.p = copy(x, 'f32', p)), g = (this.g = copy(x, 'f64', [...lo, cell, ...n]))
    const start = (this.start = new Block(x, 'i32', n[0] * n[1] * n[2] + 1))
    const count = x.geo_cubes!(P.at, P.n, g.at, g.n, start.at, start.n, 0, 0) >>> 0
    this.items = new Block(x, 'i32', count)
    if (count) x.geo_cubes!(P.at, P.n, g.at, g.n, start.at, start.n, this.items.at, count)
    this.seen = new Block(x, 'i32', p.length / 9 + 1)
    this.seen.v.fill(0)
  }
  touches(a: P, ra: number, b: P, rb: number, air = AIR): boolean {
    const { p, g, start, items, seen } = this
    return this.x.geo_rod!(p.at, p.n, g.at, g.n, start.at, start.n, items.at, items.n, seen.at, seen.n, a.x, a.y, a.z, ra, b.x, b.y, b.z, rb, air) === 1
  }
}

/** Where the plate sits in pixels, for `LayerCutter`. */
export interface PixelMap {
  minZ: number
  cx: number
  cy: number
  sizeX: number
  sizeY: number
  pxW: number
  pxH: number
  resX: number
  resY: number
  mirror: boolean
}

/** The gaps of one layer: `info` as `gaps` in layers.blood gives it, and which ones meet the layer before. */
export interface LayerGaps {
  n: number
  info: Float64Array
  pairs: Int32Array
}
export interface WholeLayer {
  /** The encoded image, and its lit pixels weighted by grey level. */
  image: Uint8Array
  lit: number
  islands: { pixels: number; col: number; row: number; halfW: number; halfH: number }[]
  gaps: LayerGaps | null
}

/** Cuts a model into layers of inside spans, as `makeRaster` in slice.ts does. */
export class LayerCutter {
  private x = load()
  private p: Block
  private lo: Block
  private hi: Block
  private order: Block
  private f: Block
  private rows: number
  private width: number
  constructor(p: Float32Array, tMin: Float64Array, tMax: Float64Array, m: PixelMap) {
    const x = this.x
    this.p = copy(x, 'f32', p)
    this.lo = copy(x, 'f64', tMin)
    this.hi = copy(x, 'f64', tMax)
    this.order = new Block(x, 'u32', tMin.length)
    const spare = new Block(x, 'u32', tMin.length)
    x.geo_sort_order!(this.lo.at, this.lo.n, this.order.at, this.order.n, spare.at, spare.n)
    spare.free()
    this.f = copy(x, 'f64', [m.minZ, m.cx, m.sizeX / 2, m.pxW, m.cy, m.sizeY / 2, m.pxH, m.resX, m.mirror ? 1 : 0])
    this.rows = m.resY
    this.width = m.resX
  }
  /** A fresh run through the layers, lowest first. */
  run(layerHeight: number) {
    const sweep = this.sweeper(layerHeight)
    return (l: number, span: (r: number, a: number, b: number) => void, endRow: (r: number) => void) => {
      const { spans, out, at } = sweep(l)
      const o = out.v, a = at.v
      let i = 0
      for (let r = 0; r < this.rows; r++) {
        while (i < spans && a[i] === r) {
          span(r, o[i * 2]!, o[i * 2 + 1]!)
          i++
        }
        endRow(r)
      }
    }
  }
  /** Each layer's inside spans, left in Blood's memory. */
  private sweeper(layerHeight: number) {
    const { x, p, lo, hi, order, f, rows } = this
    const active = new Block(x, 'u32', order.n)
    const st = copy(x, 'u32', [0, 0])
    const first = new Block(x, 'i32', rows + 1), fill = new Block(x, 'i32', rows)
    let seg = new Block(x, 'f64', 4096 * 5)
    let room = 4096
    let xs = new Block(x, 'f64', room), ws = new Block(x, 'i32', room), out = new Block(x, 'f64', room), at = new Block(x, 'i32', room / 2)
    return (l: number) => {
      const z = (l + 0.5) * layerHeight
      const n = x.geo_activate!(order.at, order.n, lo.at, lo.n, hi.at, hi.n, z, active.at, active.n, st.at, st.n)
      if (n * 5 > seg.n) {
        seg.free()
        seg = new Block(x, 'f64', n * 10)
      }
      const cuts = x.geo_cut!(p.at, p.n, active.at, n, f.at, f.n, z, seg.at, seg.n)
      const total = x.geo_count_rows!(seg.at, seg.n, cuts, first.at, first.n)
      if (total > room) {
        for (const b of [xs, ws, out, at]) b.free()
        room = total * 2
        xs = new Block(x, 'f64', room)
        ws = new Block(x, 'i32', room)
        out = new Block(x, 'f64', room)
        at = new Block(x, 'i32', room / 2)
      }
      const spans = x.geo_sweep!(seg.at, seg.n, cuts, first.at, first.n, fill.at, fill.n, xs.at, xs.n, ws.at, ws.n, out.at, out.n, at.at, at.n)
      return { spans, out, at }
    }
  }
  /** The hollowing plan: which coarse cells of each layer are solid, and which are left empty. */
  hollow(layerHeight: number, layers: number, g: { c0: number; c1: number; r0: number; r1: number; kx: number; ky: number; nx: number; ny: number }, wall: (l: number) => { rx: number; ry: number; rz: number }, withWhole: boolean, progress: (l: number) => void) {
    const { x } = this
    const sweep = this.sweeper(layerHeight)
    const n = g.nx * g.ny, words = Math.ceil(n / 32)
    const G = copy(x, 'i32', [g.c0, g.c1, g.r0, g.r1, g.kx, g.ky, g.nx])
    const count = new Block(x, 'i32', n), ok = new Block(x, 'u8', n), tmp = new Block(x, 'u8', n), bad = new Block(x, 'i32', g.nx)
    const full = new Block(x, 'u32', words * layers), core = new Block(x, 'u32', words * layers), whole = new Block(x, 'u32', withWhole ? words * layers : 0)
    const reach = new Block(x, 'i32', layers)
    let rawLit = 0
    for (let l = 0; l < layers; l++) {
      const { spans, out, at } = sweep(l)
      rawLit += x.geo_cells!(out.at, out.n, at.at, at.n, spans, G.at, G.n, count.at, count.n) >>> 0
      const { rx, ry, rz } = wall(l)
      reach.v[l] = rz
      const o = l * words * 4
      x.geo_shrink!(count.at, count.n, g.kx * g.ky, g.nx, g.ny, rx, ry, ok.at, ok.n, tmp.at, tmp.n, bad.at, bad.n, full.at + o, words, whole.at + (withWhole ? o : 0), withWhole ? words : 0, core.at + o, words)
      progress(l)
    }
    for (const b of [count, ok, tmp, bad]) b.free()
    const inner = new Block(x, 'u32', words * layers)
    const any = x.geo_inside_of!(core.at, core.n, reach.at, reach.n, words, inner.at, inner.n) > 0
    core.free()
    const res = {
      rawLit,
      any,
      full: take<Uint32Array>(full),
      whole: withWhole ? take<Uint32Array>(whole) : null,
      inner: () => take<Uint32Array>(inner),
      /** Leaves struts or posts standing in it: `f` is a cell's width, depth and height, the infill's own cell, then what hollow.blood asks for. */
      infill: (kind: 'lattice' | 'posts', f: number[], holes: number[]) => {
        const F = copy(x, 'f64', f), h = copy(x, 'f64', holes)
        if (kind === 'lattice') x.geo_lattice!(inner.at, inner.n, F.at, F.n, g.nx, g.ny, words)
        else x.geo_posts!(inner.at, inner.n, F.at, F.n, h.at, h.n, g.nx, g.ny, words)
      },
    }
    full.free()
    whole.free()
    if (any) this.carved = { inner, words, g: copy(x, 'i32', [g.c0, g.r0, g.kx, g.ky, g.nx, g.ny]), most: Math.ceil(g.nx / 2) + 1 }
    return res
  }
  private carved: { inner: Block; words: number; g: Block; most: number } | null = null
  /**
   * Whole layers done in Blood: the printer's image, islands of at least `least` pixels, and with
   * `cups` the gaps for CupFinder. `shape` is what happens to each layer after it is cut.
   */
  whole(layerHeight: number, least: number, cups: boolean, soft: boolean, levels: number, shape: LayerShape) {
    const { x, rows, width } = this
    const sweep = this.sweeper(layerHeight)
    const f = copy(x, 'f64', [width, rows, soft ? 1 : 0, levels])
    const lit = new Block(x, 'f64', 1)
    /** Makes a block at least `n` long, keeping it while it is big enough. */
    const fit = (b: Block | null, kind: Kind, n: number) => {
      if (b && b.n >= n) return b
      b?.free()
      return new Block(x, kind, Math.ceil(n * 1.5) + 16)
    }
    let image: Block | null = null, up: Block | null = null, table: Block | null = null, met: Block | null = null, info: Block | null = null
    let found = new Block(x, 'f64', 8 * 1024)
    const first = new Block(x, 'i32', rows + 1), look = new Block(x, 'i32', 2 * shape.blur + 1), softF = copy(x, 'f64', [width, rows, shape.blur, shape.blurLevels])
    let zone: Block | null = null, cut: Block | null = null, acc: Block | null = null
    /** A layer's spans: `n` of them, their ends and their rows. */
    interface Spans { n: number; s: Block; r: Block }
    const made = (n: number): Spans => ({ n: 0, s: new Block(x, 'f64', n * 2), r: new Block(x, 'i32', n) })
    /** Runs `go` into `into`, again with more room when it says it needs more. */
    const into = (to: Spans, go: (s: Block, r: Block) => number) => {
      let n = go(to.s, to.r)
      if (n > to.r.n) {
        to.s.free()
        to.r.free()
        Object.assign(to, made(Math.ceil(n * 1.5)))
        n = go(to.s, to.r)
      }
      to.n = n
      return to
    }
    const sized = made(4096), hollowed = made(4096), met1 = made(4096), met2 = made(4096)
    const past: Spans[] = []
    const shaped = (l: number): Spans & { print: Spans } => {
      const raw = sweep(l)
      let now: Spans = { n: raw.spans, s: raw.out, r: raw.at }
      const grow = shape.grow(l)
      if (grow) {
        x.geo_row_starts!(now.r.at, now.r.n, now.n, first.at, first.n)
        acc = fit(acc, 'f64', (now.n + 2 * Math.floor(grow.ry) + 3) * 2)
        const a = now, A = acc
        now = into(sized, (s, r) => x.geo_offset!(a.s.at, a.s.n, first.at, first.n, grow.rx, grow.ry, width, grow.out ? 1 : 0, A.at, A.n, s.at, s.n, r.at, r.n) >>> 0)
      }
      const circles = shape.holes(l)
      const c = this.carved
      if (c || circles.length) {
        const h = copy(x, 'f64', circles), g = c?.g ?? copy(x, 'i32', [0, 0, 1, 1, 0, 0])
        cut = fit(cut, 'f64', ((c?.most ?? 0) + circles.length / 4 + 1) * 2)
        const a = now, C = cut
        now = into(hollowed, (s, r) => x.geo_carve!(a.s.at, a.s.n, a.r.at, a.r.n, a.n, c ? c.inner.at + l * c.words * 4 : 0, c ? c.words : 0, g.at, g.n, h.at, h.n, C.at, C.n, s.at, s.n, r.at, r.n) >>> 0)
        h.free()
        if (!c) g.free()
      }
      let print = now
      if (shape.past) {
        for (const q of past) {
          const a = print
          print = into(a === met1 ? met2 : met1, (s, r) => x.geo_both!(a.s.at, a.s.n, a.r.at, a.r.n, a.n, q.s.at, q.s.n, q.r.at, q.r.n, q.n, s.at, s.n, r.at, r.n) >>> 0)
        }
        // This layer as designed, for the ones above it.
        const keep = past.length < shape.past ? made(now.n + 1024) : past.pop()!
        if (keep.r.n < now.n) {
          keep.s.free()
          keep.r.free()
          Object.assign(keep, made(Math.ceil(now.n * 1.5)))
        }
        keep.s.v.set(now.s.v.subarray(0, now.n * 2))
        keep.r.v.set(now.r.v.subarray(0, now.n))
        keep.n = now.n
        past.unshift(keep)
      }
      return { ...now, print }
    }
    type Rows = { a: Block | null; b: Block | null; id: Block | null; rows: Block; n: number }
    const empty = (): Rows => {
      const r = new Block(x, 'i32', rows + 1)
      r.v.fill(0)
      return { a: null, b: null, id: null, rows: r, n: 0 }
    }
    let cur = empty(), prev = empty(), gap = empty(), gapPrev = empty()
    return (l: number): WholeLayer => {
      const { n: spans, s: out, r: at, print } = shaped(l)
      let size: number
      if (shape.blur) {
        x.geo_row_starts!(print.r.at, print.r.n, print.n, first.at, first.n)
        const b = shape.blur
        zone = fit(zone, 'f64', (print.n * 2 + 2) * 2)
        image = fit(image, 'u8', 3 * (Math.min(print.n * 2 * (2 * b + 3) * (2 * b + 1), rows * width) + 4 * print.n + 4 * rows + 8))
        size = x.geo_soften!(print.s.at, print.s.n, first.at, first.n, softF.at, 4, zone.at, zone.n, look.at, look.n, image.at, image.n, lit.at, 1)
      } else {
        image = fit(image, 'u8', 5 * (6 * print.n + rows + 8))
        size = x.geo_encode!(print.s.at, print.s.n, print.r.at, print.r.n, print.n, f.at, f.n, image.at, image.n, lit.at, 1)
      }
      const res: WholeLayer = { image: (image.v as Uint8Array).slice(0, size), lit: lit.v[0]!, islands: [], gaps: null }
      cur.a = fit(cur.a, 'i32', spans + 1)
      cur.b = fit(cur.b, 'i32', spans + 1)
      prev.a ??= new Block(x, 'i32', 1)
      prev.b ??= new Block(x, 'i32', 1)
      cur.n = x.geo_pixels!(out.at, out.n, at.at, at.n, spans, width, cur.a.at, cur.a.n, cur.b.at, cur.b.n, cur.rows.at, cur.rows.n)
      if (l > 0 && cur.n) {
        const go = () => {
          up = fit(up, 'i32', cur.n * 3)
          return x.geo_islands!(cur.a!.at, cur.a!.n, cur.b!.at, cur.b!.n, cur.rows.at, cur.rows.n, prev.a!.at, prev.a!.n, prev.b!.at, prev.b!.n, prev.rows.at, prev.rows.n, least, up.at, up.n, found.at, found.n)
        }
        let n = go()
        if (n > found.n / 8) {
          found.free()
          found = new Block(x, 'f64', n * 8)
          n = go()
        }
        const v = found.v
        for (let i = 0; i < n; i++) {
          const [px, sc, sr, c0, c1, r0, r1] = v.subarray(i * 8, i * 8 + 7) as unknown as number[]
          res.islands.push({ pixels: px!, col: sc! / px!, row: sr! / px!, halfW: (c1! - c0!) / 2, halfH: (r1! - r0!) / 2 })
        }
      }
      if (cups) {
        const most = cur.n + rows
        gap.a = fit(gap.a, 'i32', most)
        gap.b = fit(gap.b, 'i32', most)
        gap.id = fit(gap.id, 'i32', most)
        up = fit(up, 'i32', most * 2)
        info = fit(info, 'f64', most * 7)
        const n = x.geo_gaps!(cur.a.at, cur.a.n, cur.b.at, cur.b.n, cur.rows.at, cur.rows.n, width, gap.a.at, gap.a.n, gap.b.at, gap.b.n, gap.id.at, gap.id.n, gap.rows.at, gap.rows.n, up.at, up.n, info.at, info.n)
        gap.n = gap.rows.v[rows]!
        let pairs = 0
        if (l > 0) {
          const total = gap.n + gapPrev.n + 2
          // Its length is what the hash wraps at, so it has to be exact.
          const slots = power(total * 2) * 2
          if (!table || table.n < slots) {
            table?.free()
            table = new Block(x, 'i32', slots)
          }
          met = fit(met, 'i32', total * 2)
          pairs = x.geo_meets!(gap.a.at, gap.a.n, gap.b.at, gap.b.n, gap.id.at, gap.id.n, gap.rows.at, gap.rows.n, gapPrev.a!.at, gapPrev.a!.n, gapPrev.b!.at, gapPrev.b!.n, gapPrev.id!.at, gapPrev.id!.n, gapPrev.rows.at, gapPrev.rows.n, table.at, table.n, met.at, met.n)
        }
        res.gaps = { n, info: (info.v as Float64Array).slice(0, n * 7), pairs: met ? (met.v as Int32Array).slice(0, pairs) : new Int32Array(0) }
        ;[gap, gapPrev] = [gapPrev, gap]
      }
      ;[cur, prev] = [prev, cur]
      return res
    }
  }
}

/** What is done to a layer between cutting and printing it, as `slice.ts` does. */
export interface LayerShape {
  /** Size compensation: how far outlines grow (or shrink), in pixels and rows. */
  grow: (l: number) => { rx: number; ry: number; out: boolean } | null
  /** Round holes through it, 4 numbers each: middle (column, row), half width and half height. */
  holes: (l: number) => number[]
  /** How many layers below must be solid too (Z compensation). */
  past: number
  blur: number
  blurLevels: number
}

/** `insideMesh` in Blood. */
export function bloodInsideMesh(g: InsideGrid): InsideMesh {
  const x = load()
  const { f, s } = insideGrid(g)
  const inner = copy(x, 'u32', g.inner), F = copy(x, 'i32', f), S = copy(x, 'i32', s)
  const field = new Block(x, 'f32', s[0] * s[1] * s[2])
  x.geo_gather!(inner.at, inner.n, g.nx, g.words, F.at, 3, S.at, 3, field.at, field.n)
  inner.free()
  const m = copy(x, 'f64', [...g.origin, ...g.step, ...f]), vert = new Block(x, 'i32', field.n), num = new Block(x, 'i32', 2)
  const flip = g.step[0] * g.step[1] * g.step[2] < 0 ? 1 : 0
  const go = (pos: Block, idx: Block) => x.geo_skin!(field.at, field.n, S.at, 3, m.at, m.n, flip, vert.at, vert.n, pos.at, pos.n, idx.at, idx.n, num.at, 2)
  const none = new Block(x, 'f32', 0)
  go(none, none)
  const pos = new Block(x, 'f32', num.v[0]! * 3), idx = new Block(x, 'i32', num.v[1]!)
  if (pos.n) go(pos, idx)
  return { position: take<Float32Array>(pos), index: new Uint32Array(take<Int32Array>(idx).buffer) }
}

/** `lowSpots` in Blood. */
export function bloodLowSpots(g: InsideGrid): [number, number, number][] {
  const x = load()
  const { fx, fy, sx, sy, mm3, at } = pocketGrid(g)
  const n = sx * sy
  const inner = copy(x, 'u32', g.inner), d = copy(x, 'i32', [g.nx, g.words, fx, fy, sx, sy]), open = new Block(x, 'u8', n)
  const scratch = Array.from({ length: 5 }, () => new Block(x, 'i32', n))
  for (let room = 4096; ; room *= 4) {
    const pk = new Block(x, 'f64', room * 6), found = new Block(x, 'i32', room)
    const k = x.geo_pools!(inner.at, inner.n, d.at, d.n, mm3, MIN_POCKET, open.at, open.n, ...scratch.flatMap((b) => [b.at, b.n]), pk.at, pk.n, found.at, found.n)
    if (k >= 0) {
      const v = pk.v
      return [...found.v.subarray(0, k)].sort((a, b) => v[b * 6 + 1]! - v[a * 6 + 1]!).map((i) => at(v[i * 6 + 2]!, v[i * 6 + 3]!, v[i * 6 + 4]!))
    }
    pk.free()
    found.free()
  }
}

/** `meltStrands` in Blood. */
export function bloodMelt(strands: Strand[], floor: number, push: Push, BLEND = 0.22) {
  const v = meltStep(strands, BLEND)
  const beads: number[] = [], first = [0], soft: number[] = []
  const BIAS = 1048576
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
  for (const s of strands) {
    const sb = Math.min(BLEND, s.blend ?? BLEND)
    soft.push(sb)
    const most = s.reduce((m, b) => Math.max(m, b.r), 0) + sb * 4.1
    for (const b of s) {
      beads.push(b.x, b.y, b.z, b.r)
      for (const [k, c] of [b.x, b.y, b.z].entries()) {
        lo[k] = Math.min(lo[k]!, c - most)
        hi[k] = Math.max(hi[k]!, c + most)
      }
    }
    first.push(beads.length / 4)
  }
  if (!beads.length) return
  // Blocks of 16 grid steps, with an empty one all round.
  const low = lo.map((c) => Math.floor((Math.ceil(c / v) + BIAS) / 16) - 1)
  const size = hi.map((c, k) => Math.floor((Math.floor(c / v) + BIAS) / 16) + 2 - low[k]!)
  const x = load()
  const P = copy(x, 'f64', beads), F = copy(x, 'i32', first), S = copy(x, 'f64', soft), g = copy(x, 'i32', [...low, ...size])
  const map = new Block(x, 'i32', size[0]! * size[1]! * size[2]!)
  const room = x.geo_melt_room!(P.at, P.n, F.at, F.n, S.at, S.n, g.at, g.n, v, map.at, map.n) >>> 0
  const sum = new Block(x, 'f32', room * 4096), cur = new Block(x, 'f32', room * 4096), place = new Block(x, 'i32', room * 3), used = new Block(x, 'i32', room)
  const blocks = x.geo_melt_field!(P.at, P.n, F.at, F.n, S.at, S.n, g.at, g.n, v, map.at, map.n, sum.at, sum.n, cur.at, cur.n, place.at, place.n, used.at, used.n) >>> 0
  for (const b of [P, F, S, cur, used]) b.free()
  const flat = size[0]! * size[1]! * 256
  const here = new Block(x, 'u8', flat), below = new Block(x, 'u8', flat), lists = [0, 1, 2].map(() => new Block(x, 'i32', flat))
  x.geo_melt_trim!(g.at, g.n, map.at, map.n, sum.at, sum.n, Math.ceil(floor / v), here.at, here.n, below.at, below.n, ...lists.flatMap((b) => [b.at, b.n]))
  for (const b of [here, below, ...lists]) b.free()
  const n = x.geo_melt_count!(g.at, g.n, map.at, map.n, sum.at, sum.n, place.at, place.n, blocks, v, floor) >>> 0
  if (!n) return
  const quads = new Block(x, 'i32', n * 4), pts = new Block(x, 'f64', n * 6 + 24), table = new Block(x, 'i32', power(n * 3) * 4), cells = new Block(x, 'i32', 1)
  const points = x.geo_melt_skin!(g.at, g.n, map.at, map.n, sum.at, sum.n, place.at, place.n, blocks, v, floor, BLEND, table.at, table.n, pts.at, pts.n, quads.at, quads.n, cells.at, 1) >>> 0
  for (const b of [sum, table, map, place]) b.free()
  const start = new Block(x, 'i32', points + 1), many = new Block(x, 'i32', points), near = new Block(x, 'i32', n * 8), next = new Block(x, 'f64', points * 3)
  x.geo_melt_smooth!(quads.at, quads.n, points, v, floor, pts.at, pts.n, start.at, start.n, many.at, many.n, near.at, near.n, next.at, next.n)
  const q = quads.v, c = pts.v
  for (let i = 0; i < n * 4; i += 4) {
    const a = q[i]! * 3, b = q[i + 1]! * 3, d = q[i + 2]! * 3, e = q[i + 3]! * 3
    push(c[a]!, c[a + 1]!, c[a + 2]!, c[b]!, c[b + 1]!, c[b + 2]!, c[d]!, c[d + 1]!, c[d + 2]!)
    push(c[a]!, c[a + 1]!, c[a + 2]!, c[d]!, c[d + 1]!, c[d + 2]!, c[e]!, c[e + 1]!, c[e + 2]!)
  }
}

/** `sections` in Blood. */
export function bloodSections(p: Float32Array): Slab[] {
  const grid = slabGrid(p)
  if (!grid) return []
  const { z0, n, step, minX, minY, maxX, maxY } = grid
  const x = load()
  const P = copy(x, 'f32', p), count = new Block(x, 'i32', n), fill = new Block(x, 'i32', n), sums = new Block(x, 'f64', n * 3)
  const cuts = (seg: Block) => x.geo_slabs!(P.at, P.n, z0, step, count.at, count.n, fill.at, fill.n, sums.at, sums.n, seg.at, seg.n) >>> 0
  const seg = new Block(x, 'f64', cuts(new Block(x, 'f64', 0)) * 4)
  if (seg.n) cuts(seg)
  const s = suctionGrid(minX, minY, maxX, maxY)
  const d = copy(x, 'f64', [s.nx, s.ny, s.ox, s.oy, s.h, s.omega, s.cap]), cells = s.nx * s.ny
  const most = (count.v as Int32Array).reduce((a: number, b: number) => Math.max(a, b), 0) + 1
  const inside = new Block(x, 'u8', cells), seen = new Block(x, 'u8', cells), todo = new Block(x, 'i32', cells), phi = new Block(x, 'f64', cells), cross = new Block(x, 'f64', most), way = new Block(x, 'i32', most), out = new Block(x, 'f64', 3)
  phi.v.fill(0)
  let from = 0
  const suck: Suck[] = []
  for (let k = 0; k < n; k++) {
    const m = count.v[k]!
    x.geo_suction!(seg.at, seg.n, from, m, d.at, d.n, inside.at, cells, seen.at, cells, todo.at, cells, phi.at, cells, cross.at, most, way.at, most, out.at, 3)
    suck.push({ g: out.v[0]!, cx: out.v[1]!, cy: out.v[2]! })
    from += m
  }
  const v = sums.v, pick = (k: number) => Float64Array.from({ length: n }, (_, i) => v[i * 3 + k]!)
  return slabList(z0, step, pick(0), pick(1), pick(2), suck)
}

/** Shoots rays through a mesh, as `crossings` in vents.ts does. */
export function bloodPiercer(p: Float32Array) {
  const x = load()
  const P = copy(x, 'f32', p)
  let t = new Block(x, 'f64', 256), w = new Block(x, 'i32', 256)
  return (o: [number, number, number], d: [number, number, number]) => {
    const go = () => x.geo_pierce!(P.at, P.n, ...o, ...d, t.at, t.n, w.at, w.n) >>> 0
    let n = go()
    if (n > t.n) {
      t = new Block(x, 'f64', n)
      w = new Block(x, 'i32', n)
      n = go()
    }
    const T = t.v, W = w.v
    return Array.from({ length: n }, (_, i) => ({ t: T[i]!, w: W[i]! })).sort((a, b) => a.t - b.t)
  }
}

/** The edges of a mesh, numbered as first seen. */
export interface EdgeTable {
  size: number
  /** The edge of each face side, or -1. */
  slot: Int32Array
  /** Both points of each edge, lower first. */
  ends: Int32Array
  /** How many face sides use each edge. */
  count: Int32Array
  /** Face sides on each edge, in face order: `list[first[e]..first[e + 1]]`. */
  first: Int32Array
  list: Int32Array
  /** Edges that two faces run along the same way. */
  sameWay: number
}

const take = <T extends View>(b: Block, n = b.n) => b.v.slice(0, n) as T

/** Scanning and repair (mesh.blood). */
export const mesh = {
  /**
   * Packs a mesh for drawing: each point once, in the order the triangles use them, and triangles
   * that lie together next to each other. `normal` (one per corner) is for smooth shading.
   */
  pack(p: Float32Array, normal: Float32Array | null): { position: Float32Array; normal: Float32Array | null; index: Uint32Array } {
    const x = load()
    const tris = Math.floor(p.length / 9)
    const P = copy(x, 'f32', p), tri = new Block(x, 'i32', tris * 3)
    const v = new Block(x, 'f64', tris * 3 * 3)
    const table = new Block(x, 'i32', power(tris * 4.5))
    const n = x.geo_weld_at!(P.at, P.n, 1e5, tri.at, tri.n, v.at, v.n, table.at, table.n) >>> 0
    table.free()
    P.free()
    const key = new Block(x, 'f64', tris), order = new Block(x, 'u32', tris), spare = new Block(x, 'u32', tris)
    x.geo_curve!(tri.at, tri.n, v.at, v.n, n, key.at, key.n)
    x.geo_sort_order!(key.at, key.n, order.at, order.n, spare.at, spare.n)
    spare.free()
    key.free()
    const N = copy(x, 'f32', normal ?? [])
    const first = new Block(x, 'i32', Math.max(1, n)), index = new Block(x, 'u32', tris * 3)
    for (let room = Math.max(1, n); ; room *= 2) {
      const next = new Block(x, 'i32', normal ? room + 1 : 1), position = new Block(x, 'f32', room * 3), normals = new Block(x, 'f32', normal ? room * 3 : 0)
      const used = x.geo_pack!(tri.at, tri.n, v.at, v.n, order.at, order.n, N.at, N.n, first.at, first.n, next.at, next.n, position.at, position.n, normals.at, normals.n, index.at, index.n) >>> 0
      if (used <= tris * 3) {
        const m = next.v[0]! * 3
        return { position: (position.v as Float32Array).slice(0, m), normal: normal && (normals.v as Float32Array).slice(0, m), index: (index.v as Uint32Array).slice(0, used) }
      }
      for (const b of [next, position, normals]) b.free()
    }
  },
  /** Points at `scale` steps per mm: the point of each corner (-1: not a number), and x, y, z of each. */
  weld(p: Float32Array, scale: number) {
    const x = load()
    const corners = Math.floor(p.length / 9) * 3
    const P = copy(x, 'f32', p), id = new Block(x, 'i32', corners), v = new Block(x, 'f64', corners * 3), table = new Block(x, 'i32', power(corners * 1.5))
    const n = x.geo_weld_at!(P.at, P.n, scale, id.at, id.n, v.at, v.n, table.at, table.n)
    return { tri: take<Int32Array>(id), v: take<Float64Array>(v, n * 3), n }
  },
  /** For repair: corners within `size` mm are one point. */
  weldNear(p: Float32Array, size: number) {
    const x = load()
    const corners = Math.floor(p.length / 9) * 3
    const P = copy(x, 'f32', p), tri = new Block(x, 'i32', corners), v = new Block(x, 'f64', corners * 3), table = new Block(x, 'i32', power(corners * 1.5)), st = new Block(x, 'u32', 2)
    const faces = x.geo_weld_near!(P.at, P.n, size, tri.at, tri.n, v.at, v.n, table.at, table.n, st.at, 2)
    return { tri: take<Int32Array>(tri, faces * 3), v: take<Float64Array>(v, st.v[0]! * 3), bad: st.v[1]! }
  },
  distinct(tri: ArrayLike<number>, v: ArrayLike<number>) {
    const x = load()
    const T = copy(x, 'i32', tri), V = copy(x, 'f64', v), keep = new Block(x, 'u8', tri.length / 3), table = new Block(x, 'i32', power((tri.length / 3) * 1.5) * 2), st = new Block(x, 'u32', 2)
    x.geo_distinct!(T.at, T.n, V.at, V.n, keep.at, keep.n, table.at, table.n, st.at, 2)
    return { keep: take<Uint8Array>(keep), flat: st.v[0]!, double: st.v[1]! }
  },
  edges(tri: ArrayLike<number>): EdgeTable {
    const x = load()
    const T = copy(x, 'i32', tri), slot = new Block(x, 'i32', tri.length), ends = new Block(x, 'i32', tri.length * 2), count = new Block(x, 'i32', tri.length * 2), st = new Block(x, 'u32', 1)
    let top = -1
    for (let i = 0; i < tri.length; i++) if (tri[i]! > top) top = tri[i]!
    const table = new Block(x, 'i32', top + 1), next = new Block(x, 'i32', tri.length)
    const n = x.geo_edges!(T.at, T.n, slot.at, slot.n, ends.at, ends.n, count.at, count.n, table.at, table.n, next.at, next.n, st.at, 1)
    table.free()
    next.free()
    const first = new Block(x, 'i32', n + 1), list = new Block(x, 'i32', tri.length)
    x.geo_sides!(slot.at, slot.n, count.at, n, first.at, first.n, list.at, list.n)
    return { size: n, slot: take(slot), ends: take(ends, n * 2), count: take(count, n), first: take(first), list: take(list, first.v[n]!), sameWay: st.v[0]! }
  },
  /** For auto-orient: looks at the same points from many sides. */
  sides(v: Float32Array, head: Int32Array, next: Int32Array) {
    const x = load()
    const n = v.length / 3
    const V = copy(x, 'f32', v), H = copy(x, 'i32', head), N = copy(x, 'i32', next), h = new Block(x, 'f32', n), d = new Block(x, 'f64', 9), out = new Block(x, 'f64', 6)
    return {
      starts: (a: number, b: number, c: number) => x.geo_starts!(V.at, V.n, H.at, H.n, N.at, N.n, a, b, c, h.at, h.n),
      spread(dirs: number[]) {
        d.v.set(dirs)
        x.geo_spread!(V.at, V.n, d.at, 9, out.at, 6)
        return Array.from(out.v)
      },
    }
  },
  /** A box tree over `p`, for crossings and rays. */
  tree(p: Float32Array) {
    const x = load()
    const n = Math.floor(p.length / 9)
    const P = copy(x, 'f32', p), box = new Block(x, 'f32', Math.max(1, 2 * n) * 6), node = new Block(x, 'i32', Math.max(1, 2 * n) * 3), order = new Block(x, 'u32', n)
    const mid = new Block(x, 'f32', n * 3), todo = new Block(x, 'i32', (n + 4) * 4)
    const nodes = x.geo_tree!(P.at, P.n, 6, box.at, box.n, node.at, node.n, order.at, order.n, mid.at, mid.n, todo.at, todo.n)
    mid.free()
    todo.free()
    const stack = new Block(x, 'i32', nodes + 4), r = new Block(x, 'f64', 8)
    return {
      crossings(tri: Int32Array, comp: Int32Array, good: Uint8Array) {
        const T = copy(x, 'i32', tri), C = copy(x, 'i32', comp), G = copy(x, 'u8', good), hit = new Block(x, 'u8', n)
        for (let slots = 2048; ; slots *= 8) {
          hit.v.fill(0)
          const pairs = new Block(x, 'i32', slots)
          const found = nodes ? x.geo_crossings!(P.at, P.n, T.at, T.n, C.at, C.n, G.at, G.n, box.at, box.n, node.at, node.n, order.at, order.n, hit.at, hit.n, pairs.at, pairs.n, stack.at, stack.n) : 0
          pairs.free()
          if (found < slots) return { crossing: take<Uint8Array>(hit), pairs: found }
        }
      },
      raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number, skip = -1): { t: number; tri: number } | null {
        if (!nodes) return null
        r.v.set([ox, oy, oz, dx, dy, dz, maxT])
        const tri = x.geo_cast!(P.at, P.n, box.at, box.n, node.at, node.n, order.at, order.n, r.at, 8, skip, stack.at, stack.n)
        return tri >= 0 ? { t: r.v[7]!, tri } : null
      },
    }
  },
}
export type MeshTree = ReturnType<typeof mesh.tree>
