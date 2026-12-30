import { repairMesh } from './repair'
import { repairMesh as fastRepair } from './repairFast'
import { useCore } from '../resin/geo'

// Repairs a mesh off the UI thread.
self.onmessage = (e: MessageEvent<{ positions: Float32Array; fast?: boolean; core?: Uint8Array }>) => {
  try {
    useCore(e.data.core)
    const result = (e.data.fast ? fastRepair : repairMesh)(e.data.positions)
    self.postMessage({ result }, { transfer: [result.positions.buffer] })
  } catch (err) {
    self.postMessage({ error: (err as Error).message })
  }
}
