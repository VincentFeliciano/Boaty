// Measuring on the model: click two points for the distance between them (and along each axis).
import * as THREE from 'three'
import type { SurfaceHit } from '../../engine/three/viewer'
import { getViewer } from './store.svelte'

export const measure = $state({
  points: [] as { x: number; y: number; z: number }[],
})

const asVec = (p: THREE.Vector3) => ({ x: p.x, y: p.y, z: p.z })

/** The distance and the gaps along X, Y and Z, once two points are picked. */
export function measured() {
  const [a, b] = measure.points
  if (!a || !b) return null
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z
  return { d: Math.hypot(dx, dy, dz), dx: Math.abs(dx), dy: Math.abs(dy), dz: Math.abs(dz) }
}

export function onMeasureSurface(kind: 'down' | 'move' | 'up' | 'hover', hit: SurfaceHit | null) {
  const v = getViewer()
  if (!v) return
  v.setBrush(hit, 0.8)
  if (kind !== 'down' || !hit) return
  // A third click starts a new measurement.
  measure.points = measure.points.length >= 2 ? [asVec(hit.point)] : [...measure.points, asVec(hit.point)]
  drawMeasure()
}

export function clearMeasure() {
  measure.points = []
  drawMeasure()
}

export function drawMeasure() {
  const v = getViewer()
  if (!v) return
  v.setMeasure(measure.points.map((p) => new THREE.Vector3(p.x, p.y, p.z)))
}
