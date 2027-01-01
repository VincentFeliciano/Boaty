// The engine slot: Boaty's original math, the built-in Blood engine, and any engine files dropped in
// the Engines folder. A file is tried against the original first and can only be picked if it agrees.
import { runResin } from '../engine/resin/runResin'
import { useEngine } from '../engine/choice'
import type { Took } from '../engine/resin/pipeline'

export interface Engine {
  id: string
  name: string
  state: 'ready' | 'waiting' | 'checking' | 'refused'
  why?: string
}
export type Job = 'scan' | 'repair' | 'orient' | 'supports' | 'slice'
export const JOBS: Record<Job, string> = { scan: 'Scan', repair: 'Repair', orient: 'Auto-orient', supports: 'Add supports', slice: 'Slice' }
/** One timed run, for comparing engines. */
export interface Timing {
  what: Job
  engine: string
  model: string
  triangles: number
  /** Seconds from the start to the finished result. */
  total: number
  took?: Took
}

const BUILT_IN: Engine[] = [
  { id: 'original', name: 'Original', state: 'ready' },
  { id: 'blood', name: 'Blood', state: 'ready' },
]
/** The files' bytes, kept out of reactive state. */
const cores = new Map<string, Uint8Array>()

export const engines = $state({
  // Blood unless it was switched off. A file from the Engines folder waits until it has been tried again.
  id: localStorage.getItem('boaty.engine') === 'original' ? 'original' : 'blood',
  list: BUILT_IN as Engine[],
  timings: [] as Timing[],
  checking: false,
  error: null as string | null,
})
useEngine({ id: engines.id })

/** Whether a Blood engine does the math now. */
export const bloodOn = () => engines.id !== 'original'

/** Chooses the engine for everything from now on. What is on show stays. */
export function setEngine(id: string) {
  const e = engines.list.find((x) => x.id === id)
  if (!e || e.state !== 'ready') return
  engines.id = id
  localStorage.setItem('boaty.engine', id)
  useEngine({ id, core: cores.get(id) })
  if (id !== 'original') localStorage.setItem('boaty.bloodEngine', id)
}

/** The Blood engine switch: on with the engine used last, or the built-in one. */
export function switchBlood(on: boolean) {
  const last = localStorage.getItem('boaty.bloodEngine')
  setEngine(!on ? 'original' : engines.list.some((e) => e.id === last && e.state === 'ready') ? last! : 'blood')
}

/** Looks in the Engines folder again, and tries each file found. */
export async function loadEngines() {
  if (engines.checking) return
  engines.checking = true
  engines.error = null
  const wanted = localStorage.getItem('boaty.engine')
  try {
    const files = await window.api.engines.list()
    cores.clear()
    for (const f of files) cores.set(f.name, f.bytes)
    engines.list = [...BUILT_IN, ...files.map((f) => ({ id: f.name, name: f.name.replace(/\.wasm$/i, ''), state: 'waiting' as const }))]
    if (!engines.list.some((e) => e.id === engines.id)) setEngine('blood')
    for (const f of files) {
      const e = engines.list.find((x) => x.id === f.name)!
      e.state = 'checking'
      try {
        await runResin({ kind: 'check', stl: new Uint8Array(0), core: f.bytes } as Parameters<typeof runResin>[0], () => {}, true)
        e.state = 'ready'
        if (wanted === f.name) setEngine(f.name)
      } catch (err) {
        e.state = 'refused'
        e.why = (err as Error).message
        if (engines.id === f.name) setEngine('blood')
      }
    }
  } catch (err) {
    engines.error = (err as Error).message
  } finally {
    engines.checking = false
  }
}

/** Notes how long a run took. */
export function noteTime(t: Timing) {
  engines.timings = [t, ...engines.timings].slice(0, 40)
  console.log(`timing ${JSON.stringify(t)}`)
}
