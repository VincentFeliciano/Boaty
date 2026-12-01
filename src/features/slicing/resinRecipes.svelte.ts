// Recipes (a saved way of getting a model ready) and slicing many models in one go with one.
import { formatFromName } from '../../types/ipc'
import { activate, closeModel, openDroppedFile, setLayoutWorkspace, ws } from '../workspace/store.svelte'
import type { OrientGoal } from '../../engine/resin/orient'
import { applyProfile, applySupportProfile, cancelResinSlice, clearResult, orientForResin, resin, resinFile, setHollow, setOrientGoal, setSupport, sliceResinModel } from './resin.svelte'

export interface Recipe {
  orient: boolean
  goal: OrientGoal
  /** Add supports, and with which saved set-up ('' = the current settings). */
  supports: boolean
  supportProfile: string
  /** Saved resin ('' = the current exposure). */
  resin: string
  hollow: boolean
}
export interface BatchItem {
  name: string
  state: 'waiting' | 'working' | 'done' | 'failed'
  note: string
  path?: string
  score?: number
}

function load(): Record<string, Recipe> {
  try {
    return JSON.parse(localStorage.getItem('boaty.resinRecipes') ?? '{}') as Record<string, Recipe>
  } catch {
    return {}
  }
}

export const batch = $state({
  recipe: { orient: true, goal: 'balanced', supports: true, supportProfile: '', resin: '', hollow: false } as Recipe,
  recipes: load(),
  name: '',
  items: [] as BatchItem[],
  running: false,
  error: null as string | null,
})
let files: File[] = []
let stopped = false

function persist() {
  localStorage.setItem('boaty.resinRecipes', JSON.stringify(batch.recipes))
}
export function saveRecipe(name: string) {
  const n = name.trim().slice(0, 60)
  if (!n) return
  batch.recipes[n] = $state.snapshot(batch.recipe)
  batch.name = n
  persist()
}
export function pickRecipe(name: string) {
  const r = batch.recipes[name]
  batch.name = r ? name : ''
  if (r) batch.recipe = $state.snapshot(r)
}
export function deleteRecipe(name: string) {
  delete batch.recipes[name]
  if (batch.name === name) batch.name = ''
  persist()
}

/** Sets everything up as the recipe says. */
function apply(r: Recipe) {
  if (r.resin && resin.profiles[r.resin]) applyProfile(r.resin)
  if (r.supportProfile && resin.supportProfiles[r.supportProfile]) applySupportProfile(r.supportProfile)
  if (resin.supports.enabled !== r.supports) setSupport('enabled', r.supports)
  if (resin.hollow.enabled !== r.hollow) setHollow('enabled', r.hollow)
  if (r.orient) setOrientGoal(r.goal)
}

/** Runs the recipe on the open model. */
export async function runRecipe() {
  const r = $state.snapshot(batch.recipe)
  apply(r)
  if (r.orient) await orientForResin()
  if (resin.orient.error) return
  if (r.orient && r.supports && !resin.supports.autoIslands) setSupport('autoIslands', true)
  await sliceResinModel()
}

export function addFiles(list: FileList | null) {
  for (const f of list ?? []) {
    files.push(f)
    batch.items.push({ name: f.name, state: formatFromName(f.name) ? 'waiting' : 'failed', note: formatFromName(f.name) ? '' : 'Not a supported model' })
  }
}
export function clearBatch() {
  files = []
  batch.items = []
  batch.error = null
}
export function stopBatch() {
  stopped = true
  cancelResinSlice()
}

/** Slices every waiting file with the recipe and saves the results into a folder the user picks. */
export async function runBatch() {
  if (batch.running) return
  batch.error = null
  const folder = await window.api.resin.batchFolder()
  if (!folder) return
  batch.running = true
  stopped = false
  const back = ws.activeId
  try {
    setLayoutWorkspace()
    for (let i = 0; i < batch.items.length && !stopped; i++) {
      const item = batch.items[i]!
      const file = files[i]!
      const format = formatFromName(file.name)
      if (item.state === 'done' || !format) continue
      item.state = 'working'
      item.note = 'Opening'
      const had = new Set(ws.models.map((m) => m.id))
      let opened: string | null = null
      try {
        await openDroppedFile(file, format)
        opened = ws.models.find((m) => !had.has(m.id))?.id ?? null
        if (!opened) throw new Error(ws.error ?? 'Could not open it.')
        item.note = 'Slicing'
        resin.error = null
        await runRecipe()
        if (stopped) throw new Error('Stopped')
        if (resin.error || resin.orient.error || !resin.result) throw new Error(resin.error ?? resin.orient.error ?? 'Nothing was sliced.')
        const out = resinFile()!
        const saved = await window.api.resin.save({ suggestedName: out.name, parts: out.parts, batch: true })
        if (!saved.ok) throw new Error(saved.error ?? 'Could not save it.')
        item.state = 'done'
        item.path = saved.path
        item.score = resin.result.check?.score
        const n = resin.result.islandCount
        item.note = `${resin.result.layers} layers · ${(resin.result.volumeMm3 / 1000).toFixed(1)} ml${n ? ` · ${n} island${n === 1 ? '' : 's'}` : ''}`
      } catch (err) {
        item.state = stopped ? 'waiting' : 'failed'
        item.note = stopped ? '' : (err as Error).message
        ws.error = null
      } finally {
        clearResult()
        if (opened) closeModel(opened)
      }
    }
  } finally {
    batch.running = false
    if (back && ws.models.some((m) => m.id === back)) activate(back)
  }
}
