// Resin slicer: cuts a triangle mesh into layers and rasterises each layer straight into the
// printer's run-length encoding, a row at a time, so a 12K layer never exists as a full bitmap.

import { insideVolume, type InsideGrid } from './inside.ts'
import { gooHeader, GOO_ENDING, LayerEncoder, layerRecord, type HeaderInfo } from './goo.ts'
import { estimateSeconds, layerExposure, type ResinPrinter, type ResinSettings } from './printers.ts'
import { liftSpeedFor, plainPull, sections } from './loads.ts'
import { CupFinder, type ResinCup } from './cups.ts'
import { ventBalls, type Vent } from './vents.ts'
import { bloodSections, LayerCutter } from './geo.ts'
import { blurRow, copyRows, intersectRows, LayerRows, offsetRows } from './rows.ts'

export interface ResinJob {
  /** World-space, non-indexed triangles (x,y,z per vertex). */
  positions: Float32Array
  printer: ResinPrinter
  settings: ResinSettings
  softwareVersion: string
  smallPreview?: Uint8ClampedArray
  bigPreview?: Uint8ClampedArray
  /** Leave the inside empty, keeping walls this thick, with drain holes. */
  hollow?: HollowSettings
  /** Only work out the inside, to show it: no layers are cut. */
  hollowOnly?: boolean
  /** Look for suction cups and trapped resin. */
  cups?: boolean
  /** Drain holes to drill, in the coordinates of `positions`. */
  vents?: Vent[]
  /** Cut the layers with Blood (geo.ts) instead of the code here. Same result. */
  fast?: boolean
}

/** A hollow that pulls on the film or keeps resin inside, in the model's coordinates. */
export interface ResinCupAt extends ResinCup {
  x: number
  y: number
  z: number
  /** A spot just inside it, where it starts printing. */
  at: [number, number, number]
}

export interface HollowSettings {
  /** Fill the hollow with a self-supporting lattice: one strut this thick every `infillCell` mm. */
  infill?: 'none' | 'lattice' | 'posts'
  infillCell?: number
  infillBar?: number
  /** Wall thickness (mm); 0 = solid. */
  wall: number
  /** Wall thickness at the top (mm): walls change evenly from `wall` at the bottom. Same when unset. */
  wallTop?: number
  drain: boolean
  /** Drain hole diameter (mm) and how many (1 or 2). */
  diameter: number
  holes: number
  /** How closely the inside follows the outside: smaller steps take longer. */
  detail?: 'coarse' | 'normal' | 'fine'
  /** Keep this much at the bottom of the model solid (mm). */
  solidBase?: number
  /** How high the model stands above the plate (mm), on its supports. */
  base?: number
  /** The model will be raised on supports, so holes through its floor open. */
  raised?: boolean
  /** Put the drain holes here (x, y in the model's coordinates) instead of choosing. */
  at?: [number, number][]
}

interface HollowPlan {
  c0: number
  r0: number
  kx: number
  ky: number
  nx: number
  ny: number
  words: number
  /** Per layer, the cells left unlit (cavity and drain holes); null when nothing is thick enough to hollow. */
  inner: Uint32Array | null
  /** For showing: the cells of the model before hollowing. */
  whole: Uint32Array | null
  holes: number
  blocked: number
  rawLit: number
  centres: [number, number][]
  /** Height of a layer, mm. */
  h: number
  /** Drain holes as exact circles in pixel space, cut from layer `from` to `to`. */
  drills: { c: number; r: number; rx: number; ry: number; from: number; to: number }[]
}

/** A spot that starts in mid-air: lit in its layer with nothing lit under it in the layer before. */
export interface ResinIsland {
  /** 0-based layer where it starts. */
  layer: number
  /** Centre in the model's coordinates as sliced (mm). */
  x: number
  y: number
  z: number
  areaMm2: number
  /** Centre and radius in layer-image pixels, for the layer preview. */
  col: number
  row: number
  radiusPx: number
}

/**
 * Islands smaller than this (mm², and never under 3 pixels) are left out: under about 0.17 mm across,
 * a speck can't pull the print off the film, and if it doesn't cure nothing visible is lost.
 * Support tips (0.3 mm and up) are well above it.
 */
export const MIN_ISLAND_MM2 = 0.03
const MAX_ISLANDS = 1000

export interface ResinOutput {
  /** The .goo file in pieces: header, one record per layer, ending. */
  parts: Uint8Array[]
  /** Middle of the print on the plate, and its bottom, in the coordinates it was sliced in. */
  origin: { cx: number; cy: number; minZ: number }
  layers: number
  printSeconds: number
  volumeMm3: number
  weightG: number
  bytes: number
  /** Model size as sliced (mm). */
  size: { x: number; y: number; z: number }
  /** Unsupported islands, at most MAX_ISLANDS of them; `islandCount` has the full count. */
  islands: ResinIsland[]
  islandCount: number
  cups: ResinCupAt[]
  /** Lit area of every layer (mm²). */
  areas: number[]
  /** When hollowed: resin saved (mm³), drain holes made, and holes that had nowhere to open. */
  hollow?: { savedMm3: number; holes: number; blocked: number; cavity: boolean; centres: [number, number][] }
  /** With `hollowOnly`: the empty inside, and the whole model's volume (mm³). */
  inside?: { grid: InsideGrid | null; solidMm3: number }
}

export class ResinFitError extends Error {}

/** Slices `job` into a .goo file. `progress` gets 0..1; return false from it to stop. */
export function sliceResin(job: ResinJob, progress?: (done: number) => boolean | void): ResinOutput {
  const { positions: p, printer: pr, settings: s } = job
  const triCount = Math.floor(p.length / 9)
  if (!triCount) throw new ResinFitError('The model has no triangles to slice.')
  if (!(s.layerHeight >= 0.01 && s.layerHeight <= 0.3)) throw new ResinFitError('Layer height must be between 0.01 and 0.3 mm.')

  let minX = Infinity, minY = Infinity, minZ = Infinity
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i]!, y = p[i + 1]!, z = p[i + 2]!
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
  }
  const size = { x: maxX - minX, y: maxY - minY, z: maxZ - minZ }
  if (!(size.z > 0)) throw new ResinFitError('The model is flat; there is nothing to slice.')
  if (size.x > pr.sizeX || size.y > pr.sizeY) {
    const turned = size.y <= pr.sizeX && size.x <= pr.sizeY ? ' Turning it 90° on the plate would make it fit.' : ' Scale it down or split it.'
    throw new ResinFitError(
      `The model is ${size.x.toFixed(1)} × ${size.y.toFixed(1)} mm but the ${pr.name} plate is ${pr.sizeX} × ${pr.sizeY} mm.${turned}`,
    )
  }
  if (size.z > pr.sizeZ) throw new ResinFitError(`The model is ${size.z.toFixed(1)} mm tall; the ${pr.name} prints up to ${pr.sizeZ} mm.`)

  // Centre the model on the plate and stand it on the plate. Pixel space: column 0 is the plate's
  // left edge (−X), row 0 its back edge (+Y).
  const pxW = pr.sizeX / pr.resX
  const pxH = pr.sizeY / pr.resY
  const cx = (minX + maxX) / 2
  const cy = (minY + maxY) / 2
  const col = s.mirror ? (x: number) => pr.resX - (x - cx + pr.sizeX / 2) / pxW : (x: number) => (x - cx + pr.sizeX / 2) / pxW
  const row = (y: number) => (pr.sizeY / 2 - (y - cy)) / pxH
  const flip = s.mirror ? -1 : 1

  // Triangles sorted by their lowest point so each layer only looks at the ones it can cut.
  const tMin = new Float64Array(triCount)
  const tMax = new Float64Array(triCount)
  for (let t = 0; t < triCount; t++) {
    const o = t * 9
    tMin[t] = Math.min(p[o + 2]!, p[o + 5]!, p[o + 8]!) - minZ
    tMax[t] = Math.max(p[o + 2]!, p[o + 5]!, p[o + 8]!) - minZ
  }
  const order = new Uint32Array(job.fast ? 0 : triCount)
  for (let t = 0; t < order.length; t++) order[t] = t
  if (!job.fast) order.sort((a, b) => tMin[a]! - tMin[b]!)

  const h = s.layerHeight
  const layerCount = Math.max(1, Math.ceil(size.z / h - 1e-6))
  const parts: Uint8Array[] = [new Uint8Array(0)]
  let bytes = 0
  let litPixels = 0
  const areas: number[] = []
  // Each layer's own lift speed: slowed only as much as its shape needs (see liftSpeedFor). The pull
  // comes from the model's cross-sections, scaled to the layer's exact area.
  const speeds: (number | null)[] = []
  const slabs = s.slowArea > 0 ? (job.fast ? bloodSections : sections)(p) : []
  const slabStep = slabs.length > 1 ? slabs[1]!.z - slabs[0]!.z : 1
  const liftSpeedAt = (l: number, area: number): number | null => {
    if (!(s.slowArea > 0) || l < s.bottomLayers || !slabs.length) return null
    const z = minZ + (l + 0.5) * s.layerHeight
    const k = slabs[Math.max(0, Math.min(slabs.length - 1, Math.round((z - slabs[0]!.z) / slabStep)))]!
    const shape = k.area > 1e-6 && k.pull ? k.pull / plainPull(k.area) : 1
    return liftSpeedFor(plainPull(area) * shape, s.slowArea * 100, s.liftSpeed, Math.min(s.liftSpeed, s.slowSpeed))
  }

  /**
   * Rasteriser over the layers, in order: `layer(l, span, endRow)` reports, row by row, the inside
   * spans (pixel units, by winding number) of layer l. A fresh one is made for each pass.
   */
  const cutter = job.fast ? new LayerCutter(p, tMin, tMax, { minZ, cx, cy, sizeX: pr.sizeX, sizeY: pr.sizeY, pxW, pxH, resX: pr.resX, resY: pr.resY, mirror: !!s.mirror }) : null
  const makeRaster = () => {
    if (cutter) return cutter.run(h)
    let active: number[] = []
    let next = 0
    // Crossings of the current layer: per segment (c1, r1, c2, r2) and winding sign.
    let seg = new Float64Array(4096 * 4)
    let segW = new Int8Array(4096)
    const rowCount = new Int32Array(pr.resY + 1)
    let xs = new Float64Array(4096)
    let ws = new Int8Array(4096)
    return (l: number, span: (r: number, a: number, b: number) => void, endRow: (r: number) => void) => {
      const z = (l + 0.5) * h
      while (next < triCount && tMin[order[next]!]! <= z) active.push(order[next++]!)
      active = active.filter((t) => tMax[t]! > z)

      // 1. Cut every active triangle with the plane z.
      let nSeg = 0
      for (const t of active) {
        const o = t * 9
        const az = p[o + 2]! - minZ, bz = p[o + 5]! - minZ, cz = p[o + 8]! - minZ
        const ua = az > z, ub = bz > z, uc = cz > z
        if (ua === ub && ub === uc) continue
        // Sign of the face normal's x part says whether a ray along +x enters or leaves the solid.
        const ux = p[o + 3]! - p[o]!, uy = p[o + 4]! - p[o + 1]!, uz = bz - az
        const vx = p[o + 6]! - p[o]!, vy = p[o + 7]! - p[o + 1]!, vz = cz - az
        const nx = uy * vz - uz * vy
        if (nx === 0) continue
        let k = 0
        const pts = [0, 0, 0, 0]
        const edge = (i: number, j: number, zi: number, zj: number) => {
          // Always from the lower corner, so the two triangles sharing an edge cut it at exactly the
          // same point: a rounding difference there could leave a pixel row unlit.
          if (zi > zj) {
            ;[i, j] = [j, i]
            ;[zi, zj] = [zj, zi]
          }
          const f = (z - zi) / (zj - zi)
          pts[k++] = p[o + i]! + (p[o + j]! - p[o + i]!) * f
          pts[k++] = p[o + i + 1]! + (p[o + j + 1]! - p[o + i + 1]!) * f
        }
        if (ua !== ub) edge(0, 3, az, bz)
        if (ub !== uc) edge(3, 6, bz, cz)
        if (k < 4 && uc !== ua) edge(6, 0, cz, az)
        if (k < 4) continue
        if (nSeg * 4 + 4 > seg.length) {
          const grown = new Float64Array(seg.length * 2)
          grown.set(seg)
          seg = grown
          const grownW = new Int8Array(segW.length * 2)
          grownW.set(segW)
          segW = grownW
        }
        seg[nSeg * 4] = col(pts[0]!)
        seg[nSeg * 4 + 1] = row(pts[1]!)
        seg[nSeg * 4 + 2] = col(pts[2]!)
        seg[nSeg * 4 + 3] = row(pts[3]!)
        segW[nSeg] = (nx > 0 ? -1 : 1) * flip
        nSeg++
      }

      // 2. Bucket the crossings by pixel row (counting sort), sampling each row at its centre.
      rowCount.fill(0)
      let total = 0
      for (let i = 0; i < nSeg; i++) {
        const r1 = seg[i * 4 + 1]!, r2 = seg[i * 4 + 3]!
        const lo = Math.max(0, Math.ceil(Math.min(r1, r2) - 0.5))
        const hi = Math.min(pr.resY, Math.ceil(Math.max(r1, r2) - 0.5))
        for (let r = lo; r < hi; r++) rowCount[r + 1]!++
        if (hi > lo) total += hi - lo
      }
      for (let r = 0; r < pr.resY; r++) rowCount[r + 1]! += rowCount[r]!
      if (total > xs.length) {
        xs = new Float64Array(total * 2)
        ws = new Int8Array(total * 2)
      }
      const fill = rowCount.slice(0, pr.resY)
      for (let i = 0; i < nSeg; i++) {
        const c1 = seg[i * 4]!, r1 = seg[i * 4 + 1]!, c2 = seg[i * 4 + 2]!, r2 = seg[i * 4 + 3]!
        const lo = Math.max(0, Math.ceil(Math.min(r1, r2) - 0.5))
        const hi = Math.min(pr.resY, Math.ceil(Math.max(r1, r2) - 0.5))
        for (let r = lo; r < hi; r++) {
          const f = (r + 0.5 - r1) / (r2 - r1)
          const at = fill[r]!++
          xs[at] = c1 + (c2 - c1) * f
          ws[at] = segW[i]!
        }
      }

      // 3. Sweep each row: inside wherever the winding number is non-zero, so overlapping parts
      //    (a model and its supports) merge instead of cancelling out.
      for (let r = 0; r < pr.resY; r++) {
        const a = rowCount[r]!
        const b = rowCount[r + 1]!
        if (b > a) {
          sortPairs(xs, ws, a, b)
          let wind = 0
          let start = 0
          for (let i = a; i < b; i++) {
            const was = wind
            wind += ws[i]!
            if (was === 0 && wind !== 0) start = xs[i]!
            else if (was !== 0 && wind === 0) span(r, start, xs[i]!)
          }
        }
        endRow(r)
      }
    }
  }

  // Hollowing: a first pass finds which coarse cells are solid; the inside, shrunk by the wall
  // thickness in every direction, is then left unlit in the real pass (plus drain holes).
  const hollow = job.hollow && job.hollow.wall > 0 ? planHollow(job.hollow, makeRaster(), layerCount) : null
  function planHollow(opt: HollowSettings, raster: ReturnType<typeof makeRaster>, layers: number): HollowPlan | null {
    const c0 = Math.max(0, Math.floor(Math.min(col(minX), col(maxX))) - 1)
    const c1 = Math.min(pr.resX, Math.ceil(Math.max(col(minX), col(maxX))) + 1)
    const r0 = Math.max(0, Math.floor(row(maxY)) - 1)
    const r1 = Math.min(pr.resY, Math.ceil(row(minY)) + 1)
    // Cell size: fine enough for the wall, coarse enough to keep the plan in memory.
    const area = (c1 - c0) * pxW * (r1 - r0) * pxH
    const top = opt.wallTop && opt.wallTop > 0 ? opt.wallTop : opt.wall
    const foot = Math.max(0, opt.base ?? 0) / h
    const wallAt = (l: number) => opt.wall + (top - opt.wall) * Math.max(0, Math.min(1, layers - 1 > foot ? (l - foot) / (layers - 1 - foot) : 0))
    const [parts, coarsest] = opt.detail === 'fine' ? [9, 0.2] : opt.detail === 'coarse' ? [3, 0.6] : [6, 0.3]
    const cell = Math.max(Math.min(opt.wall / parts, top / parts, coarsest), pxW, pxH, Math.sqrt((area * layers) / 120e6))
    const kx = Math.max(1, Math.round(cell / pxW))
    const ky = Math.max(1, Math.round(cell / pxH))
    const nx = Math.ceil((c1 - c0) / kx)
    const ny = Math.ceil((r1 - r0) / ky)
    const n = nx * ny
    const words = Math.ceil(n / 32)
    let full: Uint32Array = new Uint32Array(cutter ? 0 : words * layers)
    const eroded = new Uint32Array(cutter ? 0 : words * layers)
    let whole: Uint32Array | null = job.hollowOnly && !cutter ? new Uint32Array(words * layers) : null
    const count = new Uint32Array(n)
    const need = kx * ky
    const ok = new Uint8Array(n)
    const tmp = new Uint8Array(n)
    let rawLit = 0
    /** How many layers up and down the wall reaches from layer l; 0 where nothing is left empty. */
    const reach = (l: number) => {
      const rz = Math.max(1, Math.round(wallAt(l) / h))
      if (l < 1 || l >= layers - 1 || l < rz || l >= layers - rz) return 0
      return opt.solidBase && l < foot + opt.solidBase / h ? 0 : rz
    }
    const blood = cutter?.hollow(h, layers, { c0, c1, r0, r1, kx, ky, nx, ny }, (l) => ({ rx: Math.max(1, Math.round(wallAt(l) / (kx * pxW))), ry: Math.max(1, Math.round(wallAt(l) / (ky * pxH))), rz: reach(l) }), !!job.hollowOnly, (l) => {
      if (progress && progress(((l + 1) / layers) * 0.3) === false) throw new Error('canceled')
    }) ?? null
    if (blood) {
      rawLit = blood.rawLit
      full = blood.full
      whole = blood.whole
    }
    for (let l = 0; l < layers && !blood; l++) {
      const rx = Math.max(1, Math.round(wallAt(l) / (kx * pxW)))
      const ry = Math.max(1, Math.round(wallAt(l) / (ky * pxH)))
      count.fill(0)
      raster(
        l,
        (r, a, b) => {
          const pa = Math.max(c0, Math.ceil(a - 0.5))
          const pb = Math.min(c1, Math.ceil(b - 0.5))
          if (pb <= pa) return
          rawLit += pb - pa
          if (r < r0 || r >= r1) return
          const base = Math.floor((r - r0) / ky) * nx
          for (let cx = Math.floor((pa - c0) / kx); cx * kx + c0 < pb; cx++) {
            const lo = Math.max(pa, c0 + cx * kx)
            const hi = Math.min(pb, c0 + (cx + 1) * kx)
            if (hi > lo) count[base + cx]! += hi - lo
          }
        },
        () => {},
      )
      for (let i = 0; i < n; i++) ok[i] = count[i] === need ? 1 : 0
      const o = l * words
      for (let i = 0; i < n; i++) if (ok[i]) full[o + (i >> 5)]! |= 1 << (i & 31)
      if (whole) for (let i = 0; i < n; i++) if (count[i]! * 2 >= need) whole[o + (i >> 5)]! |= 1 << (i & 31)
      // Shrink in x, then y: a cell stays when every cell within the wall distance is solid.
      for (let y = 0; y < ny; y++) {
        let bad = 0
        for (let x = -rx; x < nx; x++) {
          const enter = x + rx
          if (enter < nx && !ok[y * nx + enter]) bad++
          if (enter >= nx) bad++
          const leave = x - rx - 1
          if (leave >= 0 && !ok[y * nx + leave]) bad--
          if (leave >= nx) bad--
          if (x >= 0) tmp[y * nx + x] = x - rx < 0 || bad > 0 ? 0 : 1
        }
      }
      for (let x = 0; x < nx; x++) {
        let bad = 0
        for (let y = -ry; y < ny; y++) {
          const enter = y + ry
          if (enter >= ny || !tmp[enter * nx + x]) bad++
          const leave = y - ry - 1
          if (leave >= 0 && (leave >= ny || !tmp[leave * nx + x])) bad--
          if (y >= 0 && y - ry >= 0 && bad === 0) eroded[o + ((y * nx + x) >> 5)]! |= 1 << ((y * nx + x) & 31)
        }
      }
      if (progress && progress(((l + 1) / layers) * 0.3) === false) throw new Error('canceled')
    }
    // Shrink in z: inside only when the cells rz layers above and below are inside too.
    let inner: Uint32Array = blood ? blood.inner() : new Uint32Array(words * layers)
    let any = !!blood?.any
    for (let l = 1; l < layers - 1 && !blood; l++) {
      const rz = reach(l)
      if (!rz) continue
      for (let w = 0; w < words; w++) {
        let v = 0xffffffff
        for (let j = l - rz; j <= l + rz && v; j++) v &= eroded[j * words + w]!
        if (v) {
          inner[l * words + w] = v
          any = true
        }
      }
    }
    if (!any) return { c0, r0, kx, ky, nx, ny, words, inner: null, whole, holes: 0, blocked: 0, rawLit, centres: [], drills: [], h }
    // Drain holes: straight down from the lowest part of the cavity, through the floor, into the open.
    let holes = 0
    let blocked = 0
    const centres: [number, number][] = []
    const drills: HollowPlan['drills'] = []
    if (opt.drain) {
      const isInner = (l: number, i: number) => (inner[l * words + (i >> 5)]! & (1 << (i & 31))) !== 0
      let low = -1
      for (let l = 0; l < layers && low < 0; l++) for (let w = 0; w < words; w++) if (inner[l * words + w]) { low = l; break }
      const rr = opt.diameter / 2
      const dist = (i: number, x: number, y: number) => Math.hypot(((i % nx) - x) * kx * pxW, (Math.floor(i / nx) - y) * ky * pxH)
      /** A hole's cell and the layer it starts from (the cavity's bottom there). */
      const picks: { c: number; top: number }[] = []
      if (opt.at?.length) {
        // Holes placed already (a second pass after supports were moved out of their way).
        for (const [x, y] of opt.at) {
          const hx = Math.floor((col(x) - c0) / kx)
          const hy = Math.floor((row(y) - r0) / ky)
          if (hx < 0 || hy < 0 || hx >= nx || hy >= ny) continue
          const c = hy * nx + hx
          let top = -1
          for (let l = low; l < layers && top < 0; l++) if (isInner(l, c)) top = l
          if (top >= 0) picks.push({ c, top })
        }
      }
      if (!picks.length) {
        const cells: number[] = []
        for (let i = 0; i < n; i++) if (isInner(low, i)) cells.push(i)
        const mx = cells.reduce((a, i) => a + (i % nx), 0) / cells.length
        const my = cells.reduce((a, i) => a + Math.floor(i / nx), 0) / cells.length
        const first = cells.reduce((b, i) => (dist(i, mx, my) < dist(b, mx, my) ? i : b), cells[0]!)
        const second = cells.reduce((b, i) => (dist(i, first % nx, Math.floor(first / nx)) > dist(b, first % nx, Math.floor(first / nx)) ? i : b), first)
        picks.push({ c: first, top: low })
        if (opt.holes > 1 && dist(second, first % nx, Math.floor(first / nx)) > opt.diameter * 3) picks.push({ c: second, top: low })
      }
      const maxDepth = Math.ceil((Math.max(opt.wall, top, opt.solidBase ?? 0) * 3 + 2) / h)
      const isFull = (l: number, i: number) => (full[l * words + (i >> 5)]! & (1 << (i & 31))) !== 0
      for (const { c, top } of picks) {
        const hx = c % nx
        const hy = Math.floor(c / nx)
        let open = -1
        for (let l = top - 1; l >= Math.max(0, top - maxDepth); l--) {
          if (!isFull(l, c)) {
            open = l
            break
          }
        }
        // Shown before supports are there: the floor opens once the model stands on them.
        if (open < 0 && opt.raised && top <= maxDepth) open = 0
        if (open < 0) {
          blocked++
          continue
        }
        holes++
        // Centre back in the model's coordinates, for supports to keep clear of.
        const pc = c0 + (hx + 0.5) * kx
        const pRow = r0 + (hy + 0.5) * ky
        const wx = (s.mirror ? pr.resX - pc : pc) * pxW - pr.sizeX / 2 + cx
        const wy = pr.sizeY / 2 - pRow * pxH + cy
        centres.push([wx, wy])
        // Cut as an exact circle per pixel row in the real pass: a cell-sized edge leaves crumbs.
        drills.push({ c: pc, r: pRow, rx: rr / pxW, ry: rr / pxH, from: open, to: top })
      }
    }
    const size = [kx * pxW, ky * pxH, h, Math.max(opt.infill === 'posts' ? 2 : 3, Math.min(30, opt.infillCell ?? 6))]
    if (blood && (opt.infill === 'posts' || opt.infill === 'lattice')) {
      const a = size[3]!
      const half = Math.max(0.4, Math.min(3, opt.infillBar ?? 1)) / 2 / a
      const clear = opt.diameter / 2 / a + half
      blood.infill(opt.infill, [...size, opt.infill === 'posts' ? half * half : half * half * 1.6, clear * clear], drills.flatMap((d) => [((d.c - c0) * pxW) / a, ((d.r - r0) * pxH) / a]))
      inner = blood.inner()
    } else if (opt.infill === 'posts') {
      // Upright posts on a square grid, standing on the floor of the hollow.
      const a = Math.max(2, Math.min(30, opt.infillCell ?? 6))
      const half = Math.max(0.4, Math.min(3, opt.infillBar ?? 1)) / 2 / a
      const off = (v: number) => v - Math.round(v)
      const clear = opt.diameter / 2 / a + half
      for (let y = 0; y < ny; y++) {
        const py = (y * ky * pxH) / a
        for (let x = 0; x < nx; x++) {
          const px = (x * kx * pxW) / a
          if (off(px) * off(px) + off(py) * off(py) >= half * half) continue
          // Never over a drain hole.
          if (drills.some((d) => (Math.round(px) - ((d.c - c0) * pxW) / a) * (Math.round(px) - ((d.c - c0) * pxW) / a) + (Math.round(py) - ((d.r - r0) * pxH) / a) * (Math.round(py) - ((d.r - r0) * pxH) / a) < clear * clear)) continue
          const i = y * nx + x
          for (let l = 0; l < layers; l++) inner[l * words + (i >> 5)]! &= ~(1 << (i & 31))
        }
      }
    } else if (opt.infill === 'lattice') {
      // Four families of diagonal struts through a cubic grid: every strut climbs at about 55°, so
      // none starts in mid-air, and the spaces between stay connected for draining.
      const a = Math.max(3, Math.min(30, opt.infillCell ?? 6))
      const half = Math.max(0.4, Math.min(3, opt.infillBar ?? 1)) / 2 / a
      const off = (v: number) => v - Math.round(v)
      for (let l = 0; l < layers; l++) {
        const z = ((l + 0.5) * h) / a
        for (let y = 0; y < ny; y++) {
          const py = (y * ky * pxH) / a
          for (let x = 0; x < nx; x++) {
            const i = y * nx + x
            if (!(inner[l * words + (i >> 5)]! & (1 << (i & 31)))) continue
            const px = (x * kx * pxW) / a
            const x1 = off(px - z), x2 = off(px + z), y1 = off(py - z), y2 = off(py + z)
            const r = Math.min(x1 * x1, x2 * x2) + Math.min(y1 * y1, y2 * y2)
            if (r < half * half * 1.6) inner[l * words + (i >> 5)]! &= ~(1 << (i & 31))
          }
        }
      }
    }
    return { c0, r0, kx, ky, nx, ny, words, inner, whole, holes, blocked, rawLit, centres, drills, h }
  }
  if (job.hollowOnly) {
    let grid: InsideGrid | null = null
    if (hollow?.inner) {
      const { inner, c0, r0, kx, ky, nx, ny, words, drills } = hollow
      for (const d of drills) {
        for (let y = 0; y < ny; y++) {
          for (let x = 0; x < nx; x++) {
            if (((c0 + (x + 0.5) * kx - d.c) / d.rx) ** 2 + ((r0 + (y + 0.5) * ky - d.r) / d.ry) ** 2 > 1) continue
            const i = y * nx + x
            for (let l = d.from; l < d.to; l++) inner[l * words + (i >> 5)]! |= 1 << (i & 31)
          }
        }
      }
      const x0 = c0 + 0.5 * kx
      grid = { nx, ny, layers: layerCount, words, inner, whole: hollow.whole!, origin: [(s.mirror ? pr.resX - x0 : x0) * pxW - pr.sizeX / 2 + cx, pr.sizeY / 2 - (r0 + 0.5 * ky) * pxH + cy, minZ + h / 2], step: [(s.mirror ? -1 : 1) * kx * pxW, -ky * pxH, h] }
    }
    const solidMm3 = (hollow?.rawLit ?? 0) * pxW * pxH * h
    return {
      parts: [], origin: { cx, cy, minZ }, layers: layerCount, printSeconds: 0, volumeMm3: 0, weightG: 0, bytes: 0, size: { x: maxX - minX, y: maxY - minY, z: maxZ - minZ }, islands: [], islandCount: 0, cups: [], areas: [],
      hollow: hollow ? { savedMm3: grid ? insideVolume(grid) : 0, holes: hollow.holes, blocked: hollow.blocked, cavity: !!hollow.inner, centres: hollow.centres } : undefined,
      inside: { grid, solidMm3 },
    }
  }

  const raster = makeRaster()
  /** Drain holes on layer l as circles in pixels. */
  const ventsAt = (l: number) => {
    const z = minZ + (l + 0.5) * h
    const out: { c: number; r: number; rx: number; ry: number }[] = []
    for (const b of balls) {
      const d = b.r * b.r - (z - b.z) ** 2
      if (d > 0) out.push({ c: col(b.x), r: row(b.y), rx: Math.sqrt(d) / pxW, ry: Math.sqrt(d) / pxH })
    }
    return out
  }
  const balls = (job.vents ?? []).flatMap(ventBalls)
  // Lit pixel spans (binary, by pixel centre) of this layer and the one below, for island checks.
  let cur = new SpanSet(pr.resY)
  let prev = new SpanSet(pr.resY)
  const islands: ResinIsland[] = []
  let islandCount = 0
  const minIslandPx = Math.max(3, Math.ceil(MIN_ISLAND_MM2 / (pxW * pxH)))
  const toX = s.mirror ? (c: number) => (pr.resX - c) * pxW + cx - pr.sizeX / 2 : (c: number) => c * pxW + cx - pr.sizeX / 2
  const toY = (r: number) => cy + pr.sizeY / 2 - r * pxH
  const rowSpans: number[] = []
  const cut: number[] = []
  // XY compensation (mm → pixels) and edge blur (pixels).
  const limit = (v: number | undefined) => Math.max(-0.5, Math.min(0.5, v ?? 0))
  const compNormal = limit(s.xyComp)
  const compBottom = limit((s.xyComp ?? 0) + (s.bottomXyComp ?? 0))
  const cupFinder = job.cups ? new CupFinder(pr.resX, pr.resY, pxW * pxH, h) : null
  const blur = Math.max(0, Math.min(8, Math.round(s.blur ?? 0)))
  const levels = s.antialias ? (s.aaLevel ?? 0) : 2
  const rawRows = new LayerRows(pr.resY)
  const finalRows = new LayerRows(pr.resY)
  // Z overcure compensation: the last few layers as designed. A pixel prints only if it was solid in
  // all of them too, so each surface facing the plate starts that many layers later; the light that
  // cures on past the layers below it fills them in. Before the first layer counts as solid.
  const zLayers = Math.max(0, Math.min(20, Math.round((s.zComp ?? 0) / h)))
  const zPast = Array.from({ length: zLayers }, () => new LayerRows(pr.resY))
  const zRows = new LayerRows(pr.resY)

  // Blood does the whole layer in one go.
  const whole = cutter
    ? cutter.whole(h, minIslandPx, !!cupFinder, s.antialias, s.aaLevel ?? 0, {
        grow: (l) => {
          const comp = l < s.bottomLayers ? compBottom : compNormal
          return Math.abs(comp) >= 1e-4 ? { rx: Math.abs(comp / pxW), ry: Math.abs(comp / pxH), out: comp > 0 } : null
        },
        holes: (l) => [
          ...(hollow?.drills ?? []).filter((d) => l >= d.from && l <= d.to).flatMap((d) => [d.c, d.r, d.rx, d.ry]),
          ...(balls.length ? ventsAt(l).flatMap((d) => [d.c, d.r, d.rx, d.ry]) : []),
        ],
        past: zLayers,
        blur,
        blurLevels: levels,
      })
    : null
  const keepIslands = (l: number, found: SpanGroup[]) => {
    for (const g of found) {
      if (g.pixels < minIslandPx) continue
      islandCount++
      if (islands.length >= MAX_ISLANDS) continue
      const area = g.pixels * pxW * pxH
      islands.push({
        layer: l,
        x: toX(g.col),
        y: toY(g.row),
        z: minZ + (l + 0.5) * h,
        areaMm2: area,
        col: g.col,
        row: g.row,
        radiusPx: Math.max(g.halfW, g.halfH),
      })
    }
  }
  const keepLayer = (l: number, lit: number, image: Uint8Array) => {
    litPixels += lit
    areas.push(lit * pxW * pxH)
    const speed = liftSpeedAt(l, areas[l]!)
    speeds.push(speed)
    const record = layerRecord(s, { z: (l + 1) * h, exposure: layerExposure(s, l), bottom: l < s.bottomLayers, slow: speed }, image)
    parts.push(record)
    bytes += record.length
    if (progress && progress(hollow ? 0.3 + ((l + 1) / layerCount) * 0.7 : (l + 1) / layerCount) === false) throw new Error('canceled')
  }

  for (let l = 0; l < layerCount; l++) {
    if (whole) {
      const w = whole(l)
      if (w.gaps) cupFinder!.joined(l, w.gaps)
      keepIslands(l, w.islands)
      keepLayer(l, w.lit, w.image)
      continue
    }
    const enc = new LayerEncoder()
    const comp = l < s.bottomLayers ? compBottom : compNormal
    const inner = hollow?.inner ?? null
    cur.reset()
    // 1. The layer's outline as spans, grown or shrunk by the XY compensation.
    rawRows.reset()
    raster(
      l,
      (r, a, b) => {
        rawRows.at(r)
        rawRows.push(a, b)
      },
      () => {},
    )
    rawRows.end()
    const shaped = Math.abs(comp) >= 1e-4 ? offsetRows(rawRows, comp / pxW, comp / pxH, pr.resX, comp > 0) : rawRows
    const round = balls.length ? ventsAt(l) : []
    // 2. Hollow inside and drain holes cut out, row by row.
    finalRows.reset()
    for (let r = 0; r < pr.resY; r++) {
      shaped.get(r, rowSpans)
      finalRows.at(r)
      {
        cur.startRow(r)
        // The hollow inside of this row, as pixel intervals.
        cut.length = 0
        if (inner && hollow && r >= hollow.r0 && r < hollow.r0 + hollow.ny * hollow.ky) {
          const base = Math.floor((r - hollow.r0) / hollow.ky) * hollow.nx
          const o = l * hollow.words
          let runStart = -1
          for (let x = 0; x <= hollow.nx; x++) {
            const i = base + x
            const on = x < hollow.nx && (inner[o + (i >> 5)]! & (1 << (i & 31))) !== 0
            if (on && runStart < 0) runStart = x
            else if (!on && runStart >= 0) {
              cut.push(hollow.c0 + runStart * hollow.kx, hollow.c0 + x * hollow.kx)
              runStart = -1
            }
          }
        }
        if (hollow?.drills.length) {
          let added = false
          for (const d of hollow.drills) {
            if (l < d.from || l > d.to) continue
            const dy = (r + 0.5 - d.r) / d.ry
            if (dy <= -1 || dy >= 1) continue
            const hw = d.rx * Math.sqrt(1 - dy * dy)
            cut.push(d.c - hw, d.c + hw)
            added = true
          }
          if (added) mergeIntervals(cut)
        }
        if (round.length) {
          let added = false
          for (const d of round) {
            const dy = (r + 0.5 - d.r) / d.ry
            if (dy <= -1 || dy >= 1) continue
            const hw = d.rx * Math.sqrt(1 - dy * dy)
            cut.push(d.c - hw, d.c + hw)
            added = true
          }
          if (added) mergeIntervals(cut)
        }
        let k = 0
        for (let i = 0; i < rowSpans.length; i += 2) {
          let a = rowSpans[i]!
          const b = rowSpans[i + 1]!
          while (k < cut.length && cut[k + 1]! <= a) k += 2
          let j = k
          while (a < b) {
            const ca = j < cut.length ? cut[j]! : Infinity
            const cb = j < cut.length ? cut[j + 1]! : Infinity
            const end = Math.min(b, ca)
            if (end > a) {
              finalRows.push(a, end)
              cur.add(Math.max(0, Math.ceil(a - 0.5)), Math.min(pr.resX, Math.ceil(end - 0.5)))
            }
            if (ca >= b) break
            a = Math.max(a, cb)
            j += 2
          }
        }
        rowSpans.length = 0
      }
    }
    finalRows.end()
    let printRows = finalRows
    if (zLayers) {
      const past = zPast.slice(0, Math.min(l, zLayers))
      if (past.length) {
        intersectRows(finalRows, past, zRows)
        printRows = zRows
      }
      // Remember this layer as designed (oldest out).
      const oldest = zPast.pop()!
      copyRows(finalRows, oldest)
      zPast.unshift(oldest)
    }
    // 3. Into the printer's image: blurred edges, anti-aliased edges, or plain pixels.
    if (blur > 0) {
      for (let r = 0; r < pr.resY; r++) {
        const runs = blurRow(printRows, r, blur, pr.resX, levels)
        for (let i = 0; i < runs.length; i += 2) enc.run(runs[i]!, runs[i + 1]!)
      }
    } else {
      const emit = rowEmitter(enc, pr.resX, s.antialias, s.aaLevel ?? 0)
      for (let r = 0; r < pr.resY; r++) {
        printRows.get(r, rowSpans)
        for (let i = 0; i < rowSpans.length; i += 2) emit.span(rowSpans[i]!, rowSpans[i + 1]!)
        emit.endRow()
      }
      rowSpans.length = 0
    }
    cur.endLayer()
    cupFinder?.layer(l, cur)
    if (l > 0) keepIslands(l, findIslands(cur, prev))
    ;[cur, prev] = [prev, cur]
    const image = enc.finish()
    keepLayer(l, enc.lit, image)
  }

  const volumeMm3 = litPixels * pxW * pxH * h
  const printSeconds = estimateSeconds(s, layerCount, areas, speeds)
  const weightG = (volumeMm3 / 1000) * s.density
  const info: HeaderInfo = {
    printer: pr,
    settings: s,
    layers: layerCount,
    printSeconds,
    volumeMm3,
    weightG,
    smallPreview: job.smallPreview,
    bigPreview: job.bigPreview,
    softwareVersion: job.softwareVersion,
    date: new Date(),
  }
  parts[0] = gooHeader(info)
  parts.push(GOO_ENDING)
  bytes += parts[0].length + GOO_ENDING.length
  const hollowOut = hollow
    ? { savedMm3: Math.max(0, hollow.rawLit * pxW * pxH * h - volumeMm3), holes: hollow.holes, blocked: hollow.blocked, cavity: !!hollow.inner, centres: hollow.centres }
    : undefined
  const cups = (cupFinder?.finish(layerCount - 1) ?? []).slice(0, 40).map((c) => ({ ...c, x: toX(c.col), y: toY(c.row), z: minZ + ((c.from + c.to) / 2 + 0.5) * h, at: [toX(c.atCol), toY(c.atRow), minZ + c.from * h] as [number, number, number] }))
  return { parts, origin: { cx, cy, minZ }, layers: layerCount, printSeconds, volumeMm3, weightG, bytes, size, islands, islandCount, cups, areas, hollow: hollowOut }
}

/** Lit pixel spans of one layer, [a, b) per row, rows in order. */
export class SpanSet {
  a = new Int32Array(1024)
  b = new Int32Array(1024)
  n = 0
  /** rowStart[r]..rowStart[r+1] are row r's spans. */
  rowStart: Int32Array
  private row = -1
  private rows: number
  constructor(rows: number) {
    this.rows = rows
    this.rowStart = new Int32Array(rows + 1)
  }
  reset() {
    this.n = 0
    this.row = -1
  }
  startRow(r: number) {
    while (this.row < r) this.rowStart[++this.row] = this.n
  }
  add(a: number, b: number) {
    if (b <= a) return
    // Spans arrive in order; join one that touches the last.
    if (this.n > this.rowStart[this.row]! && this.b[this.n - 1]! >= a) {
      if (b > this.b[this.n - 1]!) this.b[this.n - 1] = b
      return
    }
    if (this.n === this.a.length) {
      const na = new Int32Array(this.n * 2)
      na.set(this.a)
      this.a = na
      const nb = new Int32Array(this.n * 2)
      nb.set(this.b)
      this.b = nb
    }
    this.a[this.n] = a
    this.b[this.n] = b
    this.n++
  }
  endLayer() {
    this.startRow(this.rows)
  }
}

interface SpanGroup {
  pixels: number
  col: number
  row: number
  halfW: number
  halfH: number
}

/** Sorts pixel intervals (pairs a, b) and joins the overlapping ones, in place. */
function mergeIntervals(v: number[]) {
  const pairs: [number, number][] = []
  for (let i = 0; i < v.length; i += 2) pairs.push([v[i]!, v[i + 1]!])
  pairs.sort((a, b) => a[0] - b[0])
  v.length = 0
  for (const [a, b] of pairs) {
    if (v.length && a <= v[v.length - 1]!) v[v.length - 1] = Math.max(v[v.length - 1]!, b)
    else v.push(a, b)
  }
}

/**
 * Groups the layer's spans into connected regions (8-neighbour) and returns the ones that touch
 * nothing lit in the layer below.
 */
export function findIslands(cur: SpanSet, prev: SpanSet): SpanGroup[] {
  const n = cur.n
  if (!n) return []
  const parent = new Int32Array(n)
  for (let i = 0; i < n; i++) parent[i] = i
  const find = (i: number) => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!
      i = parent[i]!
    }
    return i
  }
  const rows = cur.rowStart.length - 1
  // Join spans in neighbouring rows that touch, including diagonally.
  for (let r = 1; r < rows; r++) {
    let i = cur.rowStart[r - 1]!
    const iEnd = cur.rowStart[r]!
    let j = cur.rowStart[r]!
    const jEnd = cur.rowStart[r + 1]!
    while (i < iEnd && j < jEnd) {
      if (cur.a[i]! <= cur.b[j]! && cur.a[j]! <= cur.b[i]!) {
        const ri = find(i), rj = find(j)
        if (ri !== rj) parent[ri] = rj
      }
      if (cur.b[i]! < cur.b[j]!) i++
      else j++
    }
  }
  // A region is held up if any of its pixels sits on a lit pixel of the layer below.
  const held = new Uint8Array(n)
  for (let r = 0; r < rows; r++) {
    let i = cur.rowStart[r]!
    const iEnd = cur.rowStart[r + 1]!
    let j = prev.rowStart[r]!
    const jEnd = prev.rowStart[r + 1]!
    while (i < iEnd && j < jEnd) {
      if (cur.a[i]! < prev.b[j]! && prev.a[j]! < cur.b[i]!) held[i] = 1
      if (cur.b[i]! < prev.b[j]!) i++
      else j++
    }
  }
  for (let i = 0; i < n; i++) if (held[i]) held[find(i)] = 1
  const groups = new Map<number, { px: number; sc: number; sr: number; c0: number; c1: number; r0: number; r1: number }>()
  for (let r = 0; r < rows; r++) {
    for (let i = cur.rowStart[r]!; i < cur.rowStart[r + 1]!; i++) {
      const root = find(i)
      if (held[root]) continue
      const a = cur.a[i]!, b = cur.b[i]!
      const len = b - a
      let g = groups.get(root)
      if (!g) groups.set(root, (g = { px: 0, sc: 0, sr: 0, c0: a, c1: b, r0: r, r1: r + 1 }))
      g.px += len
      g.sc += (len * (a + b)) / 2
      g.sr += len * (r + 0.5)
      if (a < g.c0) g.c0 = a
      if (b > g.c1) g.c1 = b
      g.r1 = r + 1
    }
  }
  return [...groups.values()].map((g) => ({
    pixels: g.px,
    col: g.sc / g.px,
    row: g.sr / g.px,
    halfW: (g.c1 - g.c0) / 2,
    halfH: (g.r1 - g.r0) / 2,
  }))
}

/** Sorts xs[a..b) ascending, carrying ws along. */
function sortPairs(xs: Float64Array, ws: Int8Array, a: number, b: number) {
  if (b - a < 48) {
    for (let i = a + 1; i < b; i++) {
      const x = xs[i]!, w = ws[i]!
      let j = i - 1
      while (j >= a && xs[j]! > x) {
        xs[j + 1] = xs[j]!
        ws[j + 1] = ws[j]!
        j--
      }
      xs[j + 1] = x
      ws[j + 1] = w
    }
    return
  }
  const idx = Array.from({ length: b - a }, (_, i) => a + i).sort((i, j) => xs[i]! - xs[j]!)
  const sx = idx.map((i) => xs[i]!)
  const sw = idx.map((i) => ws[i]!)
  xs.set(sx, a)
  ws.set(sw, a)
}

/**
 * Turns the inside spans of one row (in pixel units) into runs. With anti-aliasing, edge pixels
 * get a grey level matching how much of them the span covers; without, a pixel is lit when the
 * span covers its centre.
 */
function rowEmitter(enc: LayerEncoder, width: number, aa: boolean, levels = 0) {
  let pos = 0
  let pendPx = -1
  let pendCov = 0
  const gapTo = (x: number) => {
    if (x > pos) enc.run(x - pos, 0)
    pos = Math.max(pos, x)
  }
  const flush = () => {
    if (pendPx < 0) return
    const cov = Math.min(1, pendCov)
    // With a set number of grey levels (Chitubox's anti-aliasing level), round to the nearest one.
    const v = levels > 1 ? Math.round((Math.round(cov * levels) * 255) / levels) : Math.round(cov * 255)
    gapTo(pendPx)
    enc.run(1, v)
    pos = pendPx + 1
    pendPx = -1
  }
  const partial = (px: number, cov: number) => {
    if (px === pendPx) {
      pendCov += cov
      return
    }
    flush()
    pendPx = px
    pendCov = cov
  }
  const full = (from: number, to: number) => {
    flush()
    if (to <= from) return
    gapTo(from)
    enc.run(to - from, 255)
    pos = to
  }
  return {
    span(a: number, b: number) {
      a = Math.max(0, a)
      b = Math.min(width, b)
      if (b <= a) return
      if (!aa) {
        full(Math.max(pos, Math.ceil(a - 0.5)), Math.ceil(b - 0.5))
        return
      }
      const ia = Math.floor(a)
      const ib = Math.floor(b)
      if (ia === ib) {
        partial(ia, b - a)
        return
      }
      partial(ia, ia + 1 - a)
      full(ia + 1, ib)
      if (b > ib && ib < width) partial(ib, b - ib)
    },
    endRow() {
      flush()
      gapTo(width)
      pos = 0
    },
  }
}
