// Heatmaps over the open model: overhang steepness or wall thickness, drawn as the viewer's
// colour overlay and worked out again (after a pause) when the model changes.
import { runHeatmap } from '../../engine/geometry/runHeatmap'
import type { HeatKind } from '../../engine/geometry/heatmap'
import { activeParts, getViewer, onModelChange, ws } from './store.svelte'

export const heat = $state({
  mode: 'off' as 'off' | HeatKind,
  busy: false,
  /** Share of the surface past the limit, and the worst value (degrees or mm). */
  problemPct: 0,
  worst: 0,
  error: null as string | null,
  /** Overhang limit (degrees) and minimum wall (mm). */
  limit: 45,
  minWall: 0.8,
})

let seq = 0
let timer: ReturnType<typeof setTimeout> | null = null
let watching = false

function watch() {
  if (watching) return
  watching = true
  onModelChange(() => {
    if (heat.mode === 'off') return
    getViewer()?.setOverlay(null)
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => void draw(), 400)
  })
}

export function setHeat(mode: 'off' | HeatKind) {
  watch()
  heat.mode = mode
  heat.error = null
  if (mode === 'off') {
    seq++
    heat.busy = false
    getViewer()?.setOverlay(null)
    return
  }
  // Resin prints finer walls than filament.
  heat.minWall = localStorage.getItem('birdy.sliceMode') === 'resin' ? 0.4 : 0.8
  void draw()
}

export function setHeatLimit(key: 'limit' | 'minWall', v: number) {
  heat[key] = v
  if (heat.mode !== 'off') void draw()
}

async function draw() {
  const mode = heat.mode
  const parts = activeParts()
  if (mode === 'off' || !parts.length) return
  const id = ++seq
  heat.busy = true
  try {
    const r = await runHeatmap(parts, mode, { minWall: heat.minWall, limit: heat.limit })
    if (id !== seq || heat.mode !== mode) return
    // Paint tools draw on the same overlay: heatmaps step aside while painting.
    if (ws.tool === 'paint') {
      heat.mode = 'off'
      return
    }
    getViewer()?.setOverlay(r.positions.length ? r.positions : null, r.colors, 0.92)
    heat.problemPct = r.problemPct
    heat.worst = r.worst
  } catch (err) {
    if (id === seq) heat.error = (err as Error).message
  } finally {
    if (id === seq) heat.busy = false
  }
}
