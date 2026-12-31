// Reads a model for a small preview off the UI thread: its triangles, thinned out to a light copy.
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'
import { lightMesh, type LightMesh } from './lightMesh'

export interface PreviewMesh extends LightMesh {
  /** Size (mm) and triangles of the model itself. */
  size: [number, number, number]
  triangles: number
}
export type PreviewJob = { stl: Uint8Array } | { tris: Float32Array }

function read(stl: Uint8Array): Float32Array {
  const view = new DataView(stl.buffer, stl.byteOffset, stl.byteLength)
  const n = stl.byteLength >= 84 ? view.getUint32(80, true) : 0
  if (n && 84 + n * 50 === stl.byteLength) {
    const out = new Float32Array(n * 9)
    for (let t = 0; t < n; t++) for (let k = 0; k < 9; k++) out[t * 9 + k] = view.getFloat32(96 + t * 50 + k * 4, true)
    return out
  }
  return new STLLoader().parse(stl.slice().buffer as ArrayBuffer).getAttribute('position').array as Float32Array
}

self.onmessage = (e: MessageEvent<PreviewJob>) => {
  try {
    const p = 'stl' in e.data ? read(e.data.stl) : e.data.tris
    if (p.length < 9) throw new Error('No triangles.')
    const lo = [Infinity, Infinity, Infinity]
    const hi = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < p.length; i++) {
      const k = i % 3
      if (p[i]! < lo[k]!) lo[k] = p[i]!
      if (p[i]! > hi[k]!) hi[k] = p[i]!
    }
    const job = lightMesh(p, null, 90_000)
    let r = job.next()
    while (!r.done) r = job.next()
    const result: PreviewMesh = { ...r.value, size: [hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!], triangles: p.length / 9 }
    self.postMessage({ result }, { transfer: [result.position.buffer as ArrayBuffer, result.normal.buffer as ArrayBuffer, result.index.buffer as ArrayBuffer] })
  } catch (err) {
    self.postMessage({ error: (err as Error).message })
  }
}
