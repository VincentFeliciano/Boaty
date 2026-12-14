// Pre-supporting without the app window: read a model file, turn it the best way up (optional),
// add Boaty's supports with the islands they leave cleared, and return the pre-supported STL.
// Used by the command-line batch mode (Boaty.exe --presupport …), so scripts and AI agents can
// work through whole folders of models. No DOM, no Electron: it runs in the main process and in tests.

import * as THREE from 'three'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js'
import { DEFAULT_RESIN, RESIN_PRINTERS, type ResinPrinter } from './printers.ts'
import { DEFAULT_SUPPORTS, SUPPORT_PRESETS, spacingFor, type SupportPreset, type SupportSettings } from './supports.ts'
import { supportsWithoutIslands } from './pipeline.ts'
import { rankResin, type OrientGoal } from './orient.ts'
import { writeStl } from '../exporters/supportedStl.ts'

/** Model files the batch can read on its own. */
export const BATCH_FORMATS = ['stl', 'obj', 'ply'] as const

export interface PresupportOptions {
  /** Support size preset; leave out to keep the settings' own sizes. */
  thickness?: SupportPreset
  /** 1 to 10, more is closer together. */
  density?: number
  /** Gap under the model (mm); 0 prints it flat on the plate. */
  lift?: number
  style?: SupportSettings['style']
  raftType?: SupportSettings['raftType']
  /** Turn the model the best way up first, aiming for this. Leave out to keep it as it is in the file. */
  orient?: OrientGoal
  /** Look for islands with a quick slice and support each one (slower, safer). Default on. */
  islands?: boolean
  /** Any other support settings, e.g. a saved set-up exported from Boaty. */
  supports?: Partial<SupportSettings>
  /** Printer the model must fit (orientation picks a way up that fits). */
  printerId?: string
  layerHeight?: number
}

export interface PresupportResult {
  stl: Uint8Array
  supports: number
  onModel: number
  missed: number
  islandFixes: number
  lift: number
  /** Size of the print with its supports (mm). */
  size: { x: number; y: number; z: number }
  /** Whether it fits the printer. */
  fits: boolean
  /** The way up chosen, as the direction that was turned to face the plate; null when left as it was. */
  turned: [number, number, number] | null
  triangles: number
}

/** Triangle positions (mm) of an STL, OBJ or PLY file, with each object's own placement applied. */
export function readModelPositions(name: string, bytes: Uint8Array): Float32Array {
  const ext = name.toLowerCase().split('.').pop() ?? ''
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  let root: THREE.Object3D
  if (ext === 'stl') root = new THREE.Mesh(new STLLoader().parse(buf))
  else if (ext === 'ply') root = new THREE.Mesh(new PLYLoader().parse(buf))
  else if (ext === 'obj') root = new OBJLoader().parse(new TextDecoder().decode(bytes))
  else throw new Error(`Batch mode reads ${BATCH_FORMATS.map((f) => f.toUpperCase()).join(', ')}; open .${ext} files in Boaty and save them as STL first.`)
  root.updateMatrixWorld(true)
  const parts: Float32Array[] = []
  root.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh) return
    let geo = mesh.geometry as THREE.BufferGeometry
    if (geo.index) geo = geo.toNonIndexed()
    else geo = geo.clone()
    geo.applyMatrix4(mesh.matrixWorld)
    parts.push(new Float32Array(geo.getAttribute('position').array))
    geo.dispose()
  })
  const total = parts.reduce((n, p) => n + p.length - (p.length % 9), 0)
  if (!total) throw new Error('The file has no triangles.')
  const out = new Float32Array(total)
  let o = 0
  for (const p of parts) {
    const n = p.length - (p.length % 9)
    out.set(p.subarray(0, n), o)
    o += n
  }
  for (let i = 0; i < out.length; i++) if (!Number.isFinite(out[i]!)) throw new Error('The file has broken coordinates.')
  return out
}

/** The support settings a batch run uses: Boaty's defaults, then the given set-up, then the options. */
export function batchSupportSettings(o: PresupportOptions): SupportSettings {
  let s: SupportSettings = { ...DEFAULT_SUPPORTS, ...(o.supports ?? {}), enabled: true }
  if (o.thickness) {
    const p = SUPPORT_PRESETS[o.thickness]
    s = { ...s, tip: p.tip, shaft: p.shaft, tipLength: p.tipLength, foot: 0 }
  }
  if (o.density !== undefined) s.spacing = spacingFor(o.density)
  if (o.lift !== undefined) s.lift = o.lift
  if (o.style) s.style = o.style
  if (o.raftType) s.raftType = o.raftType
  s.autoIslands = o.islands ?? true
  // Hand-made placements belong to one model; never carry them across a batch.
  delete s.extra
  delete s.fixed
  delete s.block
  return s
}

function bounds(p: Float32Array) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < p.length; i += 3)
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k]!, p[i + k]!)
      max[k] = Math.max(max[k]!, p[i + k]!)
    }
  return { min, max }
}

/** Pre-supports one model's triangles. `progress` gets 0–1. */
export function presupport(model: Float32Array, o: PresupportOptions = {}, progress?: (done: number) => void): PresupportResult {
  const printer: ResinPrinter = RESIN_PRINTERS.find((p) => p.id === o.printerId) ?? RESIN_PRINTERS[1]!
  const s = batchSupportSettings(o)
  let p = model.slice()
  let turned: PresupportResult['turned'] = null
  if (o.orient) {
    const liftRoom = Math.max(0, s.lift)
    const best = rankResin({ positions: p, goal: o.orient, size: { x: printer.sizeX, y: printer.sizeY, z: printer.sizeZ - liftRoom } }, 1)[0]
    if (best) {
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(...best.down).normalize(), new THREE.Vector3(0, 0, -1))
      if (best.turn) q.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2))
      const v = new THREE.Vector3()
      for (let i = 0; i < p.length; i += 3) {
        v.set(p[i]!, p[i + 1]!, p[i + 2]!).applyQuaternion(q)
        p[i] = v.x
        p[i + 1] = v.y
        p[i + 2] = v.z
      }
      turned = best.down
    }
  }
  // Centred on the plate, standing on it; the supports raise it by the lift.
  const b = bounds(p)
  const cx = (b.min[0]! + b.max[0]!) / 2, cy = (b.min[1]! + b.max[1]!) / 2, z0 = b.min[2]!
  for (let i = 0; i < p.length; i += 3) {
    p[i] = p[i]! - cx
    p[i + 1] = p[i + 1]! - cy
    p[i + 2] = p[i + 2]! - z0
  }
  const settings = { ...DEFAULT_RESIN, layerHeight: o.layerHeight ?? DEFAULT_RESIN.layerHeight }
  const { gen, fixes } = supportsWithoutIslands(p, s, settings.layerHeight, settings, progress ? (d) => void progress(Math.min(0.99, d)) : undefined)
  const all = bounds(gen.positions)
  const size = { x: all.max[0]! - all.min[0]!, y: all.max[1]! - all.min[1]!, z: all.max[2]! - all.min[2]! }
  const fits = (size.x <= printer.sizeX && size.y <= printer.sizeY) || (size.y <= printer.sizeX && size.x <= printer.sizeY)
  progress?.(1)
  return {
    stl: writeStl([gen.positions], 'Boaty pre-supported model'),
    supports: gen.count,
    onModel: gen.onModel,
    missed: gen.missed,
    islandFixes: fixes,
    lift: gen.lift,
    size,
    fits: fits && size.z <= printer.sizeZ,
    turned,
    triangles: gen.positions.length / 9,
  }
}
