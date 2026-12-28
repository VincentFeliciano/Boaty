// Drill hole: click the model and a round hole is cut there, square to the surface. For keychain
// loops, screw holes, hanging holes. Uses the pin pointer (like placing resin supports).
import type { SurfaceHit } from '../../engine/three/viewer'
import { drillHole, getViewer, setTool, ws } from '../workspace/store.svelte'

export const drill = $state({
  on: false,
  /** Hole width (mm). */
  diameter: 4,
  /** How deep (mm); 0 = right through. */
  depth: 0,
})

export function startDrill() {
  drill.on = true
  if (ws.tool !== 'pin') setTool('pin')
}

export function stopDrill() {
  drill.on = false
  getViewer()?.setBrush(null)
  if (ws.tool === 'pin') setTool('select')
}

/** Whether a click on the model drills right now. */
export const drilling = () => drill.on && ws.tool === 'pin'

export function onDrillSurface(kind: 'down' | 'move' | 'up' | 'hover', hit: SurfaceHit | null) {
  const v = getViewer()
  if (!v) return
  // A ring the size of the hole shows where it goes.
  v.setBrush(hit, Math.max(0.2, drill.diameter / 2))
  if (kind !== 'down' || !hit || ws.working) return
  void drillHole(hit, drill.diameter, drill.depth)
}
