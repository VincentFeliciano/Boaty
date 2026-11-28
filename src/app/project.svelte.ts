// Projects: every open plate (each tab is a plate) with its parts, paint, modifiers, per-part
// settings, colour changes and the slice settings, saved as one .boaty file and opened again.
import { unzipSync, zipSync, strToU8, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js'
import { activate, openModelIds, openProjectPlate, plateProject, ws, type PartMeta } from '../features/workspace/store.svelte'
import { layerActionsOf, sl, slice, saveGcode } from '../features/slicing/store.svelte'
import { saneOverrides } from '../../electron/slicing/presets'
import type { LayerAction, SliceSettings } from '../types/slicing'

interface ProjectJson {
  format: 'boaty-project'
  version: 1
  plates: { file: string; name: string; parts: PartMeta[]; layerActions: LayerAction[] }[]
  settings?: SliceSettings
}

export const project = $state({ busy: null as string | null, error: null as string | null, path: null as string | null })

/** The whole project as .boaty bytes. */
export function buildProject(): { data: Uint8Array; plates: number } {
  const files: Record<string, Uint8Array> = {}
  const json: ProjectJson = { format: 'boaty-project', version: 1, plates: [], settings: $state.snapshot(sl.settings) as SliceSettings }
  openModelIds().forEach((id, i) => {
    const p = plateProject(id)
    if (!p) return
    const file = `plates/plate_${i + 1}.3mf`
    files[file] = p.model
    json.plates.push({ file, name: p.name, parts: p.parts, layerActions: $state.snapshot(layerActionsOf(id)) as LayerAction[] })
  })
  files['project.json'] = strToU8(JSON.stringify(json))
  return { data: zipSync(files, { level: 0 }), plates: json.plates.length }
}

export async function saveProject() {
  const ids = openModelIds()
  if (!ids.length) return
  project.error = null
  project.busy = 'Saving project'
  try {
    const { data, plates } = buildProject()
    const first = ws.models[0]?.name.replace(/\.[^.]+$/, '') ?? 'project'
    const r = await window.api.project.save({ suggestedName: ids.length > 1 ? `${first} and ${ids.length - 1} more` : first, data })
    if (r.ok) {
      project.path = r.path ?? null
      ws.notice = { text: `Saved the project (${plates} plate${plates === 1 ? '' : 's'}) to ${r.path}.` }
    } else if (!r.canceled) project.error = r.error ?? 'Saving the project failed.'
  } catch (err) {
    project.error = `Saving the project failed: ${(err as Error).message}`
  } finally {
    project.busy = null
  }
}

/** Reads a project file's plates. Throws on files that aren't Boaty projects. */
export function readProject(data: Uint8Array): { json: ProjectJson; files: Record<string, Uint8Array> } {
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(data)
  } catch {
    throw new Error('That file is not a Boaty project.')
  }
  const raw = files['project.json']
  if (!raw) throw new Error('That file is not a Boaty project.')
  const json = JSON.parse(strFromU8(raw)) as ProjectJson
  if (json?.format !== 'boaty-project' || !Array.isArray(json.plates)) throw new Error('That file is not a Boaty project.')
  if (json.version > 1) throw new Error('This project was saved by a newer Boaty. Update Boaty to open it.')
  return { json, files }
}

export async function openProject() {
  project.error = null
  try {
    const picked = await window.api.project.open()
    if (!picked) return
    await openProjectBytes(picked.name, picked.data)
  } catch (err) {
    project.error = (err as Error).message
    ws.error = project.error
  }
}

/** Opens every plate of a project file. */
export async function openProjectBytes(fileName: string, data: Uint8Array) {
  project.busy = 'Opening project'
  try {
    const { json, files } = readProject(data)
    let opened = 0
    for (const plate of json.plates.slice(0, 50)) {
      const model = files[plate.file]
      if (!model) continue
      if (await openProjectPlate(plate.name, model, Array.isArray(plate.parts) ? plate.parts : [])) {
        opened++
        const id = ws.activeId
        if (id && Array.isArray(plate.layerActions)) {
          sl.layerActions[id] = plate.layerActions.filter((a) => a && Number.isFinite(a.z) && a.z > 0 && ['color', 'pause', 'gcode', 'temp', 'retract', 'pa'].includes(a.kind))
        }
      }
    }
    const s = json.settings
    if (s && typeof s.machine === 'string' && typeof s.process === 'string' && typeof s.filament === 'string') {
      sl.settings = { machine: s.machine, process: s.process, filament: s.filament, overrides: saneOverrides({ ...(s.overrides ?? {}) }) }
    }
    ws.notice = { text: `Opened ${fileName}: ${opened} plate${opened === 1 ? '' : 's'}.` }
    return opened
  } finally {
    project.busy = null
  }
}

export const slicingAll = $state({ running: false, done: 0, total: 0, results: [] as { name: string; ok: boolean; detail: string }[] })

/**
 * Slices every open plate in turn and saves each G-code to the G-code folder (asked for once if
 * none is set).
 */
export async function sliceAllPlates() {
  const ids = openModelIds()
  if (!ids.length || slicingAll.running) return
  Object.assign(slicingAll, { running: true, done: 0, total: ids.length, results: [] })
  try {
    for (const id of ids) {
      const name = ws.models.find((m) => m.id === id)?.name ?? 'Plate'
      activate(id)
      await slice()
      if (sl.error || !sl.result?.ok) {
        slicingAll.results.push({ name, ok: false, detail: sl.error ?? 'Slicing failed.' })
      } else {
        await saveGcode(!sl.gcodeFolder)
        const s = sl.result.summary
        slicingAll.results.push({ name, ok: !sl.error, detail: sl.error ?? `${s?.printTime ?? '?'} · ${s?.filamentG?.toFixed(1) ?? '?'} g` })
      }
      slicingAll.done++
    }
  } finally {
    slicingAll.running = false
  }
}
