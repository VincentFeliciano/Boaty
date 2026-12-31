import type { Vent } from './vents'
import type { InsideResult, OrientResult, SupportsResult, ResinWorkerJob, ResinWorkerOutput } from './resin.worker'

let current: Worker | null = null

/** Runs one resin slice in its own worker. `cancelResin` stops it. */
export function runResin(job: ResinWorkerJob & { kind: 'orient' }, onProgress: (done: number) => void): Promise<OrientResult>
export function runResin(job: ResinWorkerJob & { kind: 'supports' }, onProgress: (done: number) => void): Promise<SupportsResult>
export function runResin(job: ResinWorkerJob & { kind: 'vents' }, onProgress: (done: number) => void): Promise<(Vent | null)[]>
export function runResin(job: ResinWorkerJob & { kind: 'hollow' }, onProgress: (done: number) => void): Promise<InsideResult>
export function runResin(job: ResinWorkerJob, onProgress: (done: number) => void, aside?: boolean): Promise<ResinWorkerOutput>
export function runResin(job: ResinWorkerJob, onProgress: (done: number) => void, aside = false): Promise<ResinWorkerOutput | InsideResult | OrientResult | SupportsResult | (Vent | null)[]> {
  // `aside` runs beside whatever else is going on, and can't be cancelled by it.
  if (!aside) cancelResin()
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./resin.worker.ts', import.meta.url), { type: 'module' })
    if (!aside) current = worker
    const done = () => {
      worker.terminate()
      if (current === worker) current = null
    }
    worker.onmessage = (e: MessageEvent<{ progress?: number; result?: ResinWorkerOutput; error?: string }>) => {
      if (e.data.progress !== undefined) return onProgress(e.data.progress)
      done()
      if (e.data.result) resolve(e.data.result)
      else reject(new Error(e.data.error ?? 'Slicing failed'))
    }
    worker.onerror = (e) => {
      done()
      reject(new Error(e.message || 'Slicing failed'))
    }
    ;(worker as Worker & { cancel?: () => void }).cancel = () => {
      done()
      reject(new Error('canceled'))
    }
    worker.postMessage(job, [job.stl.buffer as ArrayBuffer])
  })
}

export function cancelResin() {
  const w = current as (Worker & { cancel?: () => void }) | null
  w?.cancel?.()
}
