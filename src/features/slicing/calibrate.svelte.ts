// Opens a calibration print as a new plate, with its per-part settings and layer actions, and
// applies the value the user picks afterwards.
import { write3mf } from '../../engine/exporters/threemf'
import { flowSquares, pressureAdvanceTower, retractionTowers, temperatureTower, type Calibration, type CalibrationKind } from '../../engine/geometry/calibration'
import { openProjectPlate, ws } from '../workspace/store.svelte'
import { setExtra, setOverride, sl } from './store.svelte'

export const calib = $state({
  /** The calibration on the active plate, so its steps can be picked from. */
  current: null as null | { kind: CalibrationKind; modelId: string; cal: Calibration },
  applied: null as string | null,
})

export function buildCalibration(kind: CalibrationKind, p: { from: number; to: number; step: number }): Calibration {
  if (kind === 'temperature') return temperatureTower(p.from, p.to, p.step)
  if (kind === 'flow') return flowSquares(p.from, p.to, p.step)
  if (kind === 'retraction') return retractionTowers(p.from, p.to, p.step)
  return pressureAdvanceTower(p.from, p.to, p.step)
}

export async function openCalibration(kind: CalibrationKind, p: { from: number; to: number; step: number }) {
  const cal = buildCalibration(kind, p)
  const model = write3mf(cal.parts.map((x) => ({ name: x.name, positions: x.tris })), cal.name)
  const ok = await openProjectPlate(`${cal.name}.3mf`, model, cal.parts.map((x) => ({ name: x.name, settings: x.settings })))
  if (!ok || !ws.activeId) return
  sl.layerActions[ws.activeId] = cal.actions
  calib.current = { kind, modelId: ws.activeId, cal }
  calib.applied = null
}

/** Puts the picked value into the slice settings for future prints. */
export function applyCalibration(value: number) {
  const c = calib.current
  if (!c) return
  if (c.kind === 'temperature') setOverride('nozzleTemp', value)
  else if (c.kind === 'flow') setExtra('print_flow_ratio', String(value))
  else if (c.kind === 'retraction') setExtra('retraction_length', String(value))
  else {
    setOverride('pressureAdvance', value)
  }
  calib.applied = `${value}`
}
