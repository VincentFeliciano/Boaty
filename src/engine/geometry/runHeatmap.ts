import type * as THREE from 'three'
import type { HeatKind, HeatResult } from './heatmap'
import { worldTriangles } from './runPrintCheck'

let worker: Worker | null = null
let seq = 0
const pending = new Map<number, { resolve: (r: HeatResult) => void; reject: (e: Error) => void }>()

function getWorker() {
  if (!worker) {
    worker = new Worker(new URL('./heatmap.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent<{ id: number; result?: HeatResult; error?: string }>) => {
      const job = pending.get(e.data.id)
      if (!job) return
      pending.delete(e.data.id)
      if (e.data.result) job.resolve(e.data.result)
      else job.reject(new Error(e.data.error ?? 'Heatmap failed'))
    }
  }
  return worker
}

/** Heatmap colours for the given parts, in world space. */
export function runHeatmap(parts: THREE.Object3D[], kind: HeatKind, opts: { minWall: number; limit: number }): Promise<HeatResult> {
  const chunks = parts.map((p) => worldTriangles(p).positions)
  const positions = new Float32Array(chunks.reduce((s, c) => s + c.length, 0))
  let at = 0
  for (const c of chunks) {
    positions.set(c, at)
    at += c.length
  }
  const id = ++seq
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    getWorker().postMessage({ id, kind, positions, ...opts }, [positions.buffer])
  })
}
