import { packMesh, type PackedMesh } from './packMesh.ts'

self.onmessage = (e: MessageEvent<{ position: Float32Array; normal: Float32Array | null }>) => {
  try {
    const result: PackedMesh = packMesh(e.data.position, e.data.normal)
    const give = [result.position.buffer, result.index.buffer, ...(result.normal ? [result.normal.buffer] : [])] as ArrayBuffer[]
    self.postMessage({ result }, { transfer: give })
  } catch (err) {
    self.postMessage({ error: (err as Error).message })
  }
}
