import { exposureTest } from './exposureTest'
import type { ResinPrinter, ResinSettings } from './printers'
import { sliceSupported, supportsWithoutIslands, type ReadySupports, type Took } from './pipeline'
import { measureResin as fastMeasure, rankResin as fastRank } from './orientFast'
import { bloodInsideMesh, bloodLowSpots, bloodPiercer, useCore } from './geo'
import { checkEngine } from '../engineCheck'
import { measureResin, rankResin, type OrientJob, type ResinOrient } from './orient'
import { insideMesh, lowSpots, type InsideGrid, type InsideMesh } from './inside'
import { sliceResin, type HollowSettings, type ResinOutput } from './slice'
import { planVents, type Vec, type Vent } from './vents'
import type { SupportSettings } from './supports'

export interface ResinWorkerJob {
  /** 'test' builds the exposure test print instead of slicing a model. */
  kind?: 'slice' | 'check' | 'test' | 'orient' | 'vents' | 'supports' | 'hollow'
  /** For 'orient': what to aim for and with which triangles. */
  orient?: OrientJob
  /** Binary STL of the model as placed in the workspace (not used for the test print). */
  stl: Uint8Array
  printer: ResinPrinter
  settings: ResinSettings
  softwareVersion: string
  smallPreview?: Uint8ClampedArray
  bigPreview?: Uint8ClampedArray
  supports?: SupportSettings
  /** Drain holes to drill (model coordinates). */
  vents?: Vent[]
  /** For 'vents': a spot inside each hollow to drain (model coordinates), and the hole radius. */
  drain?: { at: Vec[]; r: number; lift?: number; onPlate?: boolean }
  hollow?: HollowSettings
  /** Use the Blood engine (geo.ts). */
  fast?: boolean
  /** An engine file to use for that instead of the built-in one. */
  core?: Uint8Array
  /** Supports worked out before, to slice with as they are. */
  ready?: ReadySupports
}

export interface ResinWorkerOutput extends ResinOutput {
  took: Took
  ready?: ReadySupports
  /** Supports Boaty added: how many, how many stand on the model, the lift, and their triangles for the 3D view. */
  support?: { count: number; onModel: number; missed: number; moved: number; cut: number; lift: number; preview: Float32Array; spots: Float32Array; load: number; starter: boolean; kept: number; ledges: number; longRuns: number; narrow: boolean }
  islandFixes?: number
}

/** Supports on their own, before slicing. */
export interface SupportsResult {
  support: NonNullable<ResinWorkerOutput['support']>
  islandFixes: number
  ready: ReadySupports
  took: Took
}

/** The inside of the model as it will be hollowed, before slicing. */
export interface InsideResult {
  mesh: InsideMesh | null
  /** Its layers, for pictures. */
  grid: InsideGrid | null
  /** The lowest spot of each pocket, for air holes. */
  lows: Vec[]
  savedMm3: number
  /** The whole model, solid. */
  solidMm3: number
  holes: number
  blocked: number
  height: number
}

export interface OrientResult {
  ranked: ResinOrient[]
  now: Omit<ResinOrient, 'score'>
}

/** Binary STL to non-indexed triangle positions. */
function stlTriangles(stl: Uint8Array) {
  const view = new DataView(stl.buffer, stl.byteOffset, stl.byteLength)
  const n = Math.min(view.getUint32(80, true), Math.floor((stl.byteLength - 84) / 50))
  const out = new Float32Array(n * 9)
  for (let t = 0; t < n; t++) {
    const o = 84 + t * 50 + 12
    for (let k = 0; k < 9; k++) out[t * 9 + k] = view.getFloat32(o + k * 4, true)
  }
  return out
}

// Slices for resin off the UI thread, reporting progress as it goes. A job the Blood engine can't
// finish (a plate too big for its memory, say) is done again by the original, which gives the same.
self.onmessage = (e: MessageEvent<ResinWorkerJob>) => {
  const job = e.data
  try {
    useCore(job.core)
    run(job)
  } catch (err) {
    if (job.fast && job.kind !== 'check') {
      try {
        run({ ...job, fast: false, ready: undefined })
        return
      } catch (again) {
        err = again
      }
    }
    self.postMessage({ error: (err as Error).message })
  }
}

function run(job: ResinWorkerJob) {
  {
    if (job.kind === 'check') {
      checkEngine()
      self.postMessage({ result: true })
      return
    }
    if (job.kind === 'test') {
      const result = exposureTest(job.printer, job.settings, job.softwareVersion)
      self.postMessage({ result }, { transfer: result.parts.map((p) => p.buffer as ArrayBuffer) })
      return
    }
    if (job.kind === 'orient' && job.orient) {
      const o = job.orient
      const result: OrientResult = { ranked: (job.fast ? fastRank : rankResin)(o), now: (job.fast ? fastMeasure : measureResin)(o) }
      self.postMessage({ result })
      return
    }
    if (job.kind === 'vents' && job.drain) {
      const tri = stlTriangles(job.stl)
      // Spots from a supported slice are on the raised model.
      let up = 0
      if (job.drain.lift !== undefined) {
        let z0 = Infinity
        for (let i = 2; i < tri.length; i += 3) z0 = Math.min(z0, tri[i]!)
        up = job.drain.lift - z0
      }
      self.postMessage({ result: planVents(tri, job.drain.at.map(([x, y, z]) => [x, y, z - up]), job.drain.r, job.drain.onPlate, job.fast ? bloodPiercer(tri) : undefined) })
      return
    }
    let last = 0
    if (job.kind === 'hollow' && job.hollow) {
      // Thicker layers than the print's show the same inside, sooner.
      const layerHeight = Math.max(job.settings.layerHeight, Math.min(0.15, job.hollow.wall / 8))
      const out = sliceResin({ positions: stlTriangles(job.stl), printer: job.printer, settings: { ...job.settings, layerHeight }, softwareVersion: '', hollow: job.hollow, hollowOnly: true, fast: job.fast }, (done) => {
        if (done - last >= 0.004) self.postMessage({ progress: Math.min(0.95, (last = done) / 0.3) })
      })
      const mesh = out.inside!.grid ? (job.fast ? bloodInsideMesh : insideMesh)(out.inside!.grid) : null
      const lows = out.inside!.grid ? (job.fast ? bloodLowSpots : lowSpots)(out.inside!.grid) : []
      const grid = out.inside!.grid
      const result: InsideResult = { mesh, grid, lows, savedMm3: out.hollow?.savedMm3 ?? 0, solidMm3: out.inside!.solidMm3, holes: out.hollow?.holes ?? 0, blocked: out.hollow?.blocked ?? 0, height: out.size.z }
      self.postMessage({ result }, { transfer: mesh ? [mesh.position.buffer as ArrayBuffer, mesh.index.buffer as ArrayBuffer, grid!.inner.buffer as ArrayBuffer, grid!.whole.buffer as ArrayBuffer] : [] })
      return
    }
    if (job.kind === 'supports' && job.supports) {
      const t0 = performance.now()
      const { gen, fixes, extra } = supportsWithoutIslands(stlTriangles(job.stl), job.supports, job.settings.layerHeight, job.settings, (done) => {
        if (done - last >= 0.01) self.postMessage({ progress: (last = done) })
      }, job.fast)
      const { positions: _, ...rest } = gen
      const result: SupportsResult = { support: { count: gen.count, onModel: gen.onModel, missed: gen.missed, moved: gen.moved, cut: gen.cut, lift: gen.lift, preview: gen.supports, spots: gen.spots, load: gen.load, starter: !!gen.starter, kept: gen.keptClear.length / 3, ledges: gen.ledges, longRuns: gen.longRuns, narrow: gen.narrow }, islandFixes: fixes, ready: { gen: rest, extra, fixes }, took: { supports: (performance.now() - t0) / 1000, layers: 0, reused: false } }
      self.postMessage({ result }, { transfer: [gen.supports.buffer as ArrayBuffer] })
      return
    }
    const { support: gen, ...sliced } = sliceSupported({ ...job, cups: true }, stlTriangles(job.stl), job.supports, (done) => {
      if (done - last >= 0.01 || done === 1) {
        last = done
        self.postMessage({ progress: done })
      }
    }, job.ready)
    const support = gen ? { count: gen.count, onModel: gen.onModel, missed: gen.missed, moved: gen.moved, cut: gen.cut, lift: gen.lift, preview: gen.supports, spots: gen.spots, load: gen.load, starter: !!gen.starter, kept: gen.keptClear.length / 3, ledges: gen.ledges, longRuns: gen.longRuns, narrow: gen.narrow } : undefined
    const result: ResinWorkerOutput = { ...sliced, support }
    const transfer = result.parts.map((p) => p.buffer as ArrayBuffer)
    if (support) transfer.push(support.preview.buffer as ArrayBuffer)
    self.postMessage({ result }, { transfer })
  }
}
