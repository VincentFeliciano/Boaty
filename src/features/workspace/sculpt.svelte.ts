// The sculpt tool: drag on the model to shape it. Each stroke is one undo step.
import * as THREE from 'three'
import { SculptMesh, type SculptMode } from '../../engine/geometry/sculpt'
import type { SurfaceHit } from '../../engine/three/viewer'
import { beginSculpt, endSculpt, getViewer, partInfo, type SculptTarget } from './store.svelte'

export const SCULPT_MODES: Record<SculptMode, { label: string; what: string }> = {
  draw: { label: 'Raise', what: 'Pushes the surface out (hold Shift to carve in)' },
  inflate: { label: 'Inflate', what: 'Swells along the surface (hold Shift to shrink)' },
  smooth: { label: 'Smooth', what: 'Evens out bumps' },
  flatten: { label: 'Flatten', what: 'Levels the area' },
  pinch: { label: 'Pinch', what: 'Pulls the surface together into a crease (hold Shift to spread)' },
}

export const sculpt = $state({
  mode: 'draw' as SculptMode,
  /** Brush radius, mm. */
  radius: 4,
  /** 0–100. */
  strength: 50,
  /** Add triangles under the brush where the mesh is too coarse. */
  detail: true,
  /** Finest triangle edge it adds, as a share of the radius. */
  fine: 0.15,
})

let mesh: SculptMesh | null = null
/** The part `mesh` belongs to as it stands; another part, or a moved one, starts over. */
let of: { part: THREE.Object3D; at: string } | null = null
let stroke: { target: SculptTarget; last: THREE.Vector3 } | null = null
const where = (p: THREE.Object3D) => {
  p.updateMatrixWorld(true)
  return p.matrixWorld.elements.map((v) => v.toFixed(5)).join()
}

export function onSculptSurface(kind: 'down' | 'move' | 'up' | 'hover', hit: SurfaceHit | null, e: PointerEvent) {
  const v = getViewer()
  if (!v) return
  v.setBrush(hit, sculpt.radius)
  if (kind === 'up') {
    if (stroke) {
      endSculpt(stroke.target)
      if (of) of = { part: stroke.target.part, at: where(stroke.target.part) }
    }
    stroke = null
    return
  }
  if (!hit) return
  if (kind === 'down') {
    if (partInfo(hit.part).role) return
    const same = mesh && of && of.part === hit.part && of.at === where(hit.part)
    const t = beginSculpt(hit.part, same ? mesh!.triangles() : null)
    if (!t) return
    if (!same) mesh = new SculptMesh(t.triangles)
    of = { part: t.part, at: '' }
    stroke = { target: t, last: hit.point.clone().addScalar(1e6) }
  }
  if (!stroke || !mesh) return
  // Even spacing along the drag, so speed doesn't change the depth.
  if (hit.point.distanceTo(stroke.last) < sculpt.radius * 0.15) return
  stroke.last.copy(hit.point)
  const c: [number, number, number] = [hit.point.x, hit.point.y, hit.point.z]
  const n: [number, number, number] = [hit.normal.x, hit.normal.y, hit.normal.z]
  const target = stroke.target
  let whole = false
  if (sculpt.detail && sculpt.mode !== 'smooth') whole = mesh.refine(c, sculpt.radius, Math.max(0.05, sculpt.radius * sculpt.fine))
  const changed = mesh.dab(sculpt.mode, c, n, sculpt.radius, (sculpt.strength / 50) * (e.shiftKey ? -1 : 1))
  const geo = target.mesh.geometry
  if (whole) {
    const pos = new THREE.BufferAttribute(mesh.triangles(target.offset), 3)
    geo.setAttribute('position', pos)
    geo.deleteAttribute('normal')
    geo.computeVertexNormals()
  } else {
    const pos = geo.getAttribute('position') as THREE.BufferAttribute
    const nor = geo.getAttribute('normal') as THREE.BufferAttribute
    const a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3()
    for (const t of changed) {
      mesh.write(t, pos.array as Float32Array, target.offset)
      a.fromBufferAttribute(pos, t * 3)
      b.fromBufferAttribute(pos, t * 3 + 1).sub(a)
      d.fromBufferAttribute(pos, t * 3 + 2).sub(a)
      b.cross(d).normalize()
      for (let k = 0; k < 3; k++) nor.setXYZ(t * 3 + k, b.x, b.y, b.z)
    }
    pos.needsUpdate = true
    nor.needsUpdate = true
  }
  // The pointer is tested against these.
  geo.computeBoundingBox()
  geo.computeBoundingSphere()
  v.changed()
}
