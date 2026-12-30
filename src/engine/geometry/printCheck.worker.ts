import { checkPrintability, type CheckInput } from './printCheck'
import { checkPrintability as fastCheck } from './printCheckFast'
import { useCore } from '../resin/geo'

// Runs mesh diagnostics off the UI thread.
self.onmessage = (e: MessageEvent<{ id: number; input: CheckInput; fast?: boolean; core?: Uint8Array }>) => {
  const { id, input } = e.data
  try {
    if (e.data.fast) useCore(e.data.core)
    const report = (e.data.fast ? fastCheck : checkPrintability)(input)
    // Hand the highlight buffers over rather than copying them.
    const buffers = Object.values(report.marks ?? {}).flatMap((m) => (m ? [m.buffer as ArrayBuffer] : []))
    self.postMessage({ id, report }, { transfer: buffers })
  } catch (err) {
    self.postMessage({ id, error: (err as Error).message })
  }
}
