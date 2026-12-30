// Painting on the model for the slicer: where supports must or must not go, where the seam goes,
// and (on multi-filament printers) which filament prints which area. Paint is kept per triangle
// in each part's own triangle order, so it moves with the part.
import * as THREE from 'three'
import type { SurfaceHit } from '../../engine/three/viewer'
import { worldTriangles } from '../../engine/geometry/runPrintCheck'
import type { PaintLayer } from '../../types/slicing'
import { paintedPieces, readPaint } from '../../engine/paintCode'
import { colorsOf } from '../slicing/store.svelte'
import { activeParts, getViewer, onModelChange, partInfo, plateEdited, ws } from './store.svelte'

const PAINT_BASE: { id: PaintLayer; label: string; values: { v: number; label: string; color: string; title: string }[] }[] = [
  {
    id: 'supports',
    label: 'Supports',
    values: [
      { v: 1, label: 'Support here', color: '#3fd07f', title: 'Supports always go under this area' },
      { v: 2, label: 'No support', color: '#ff4d5e', title: 'Supports never touch this area' },
    ],
  },
  {
    id: 'seam',
    label: 'Seam',
    values: [
      { v: 1, label: 'Seam here', color: '#4da3ff', title: 'Each layer starts and ends here, so the seam line lands on this area' },
      { v: 2, label: 'No seam', color: '#ff9f40', title: 'Keep the seam off this area' },
    ],
  },
  {
    id: 'color',
    label: 'Colour',
    values: [],
  },
]

/** What can be painted. Colours are the filaments set up in the Slice panel. */
export const paintLayers = () =>
  PAINT_BASE.map((l) => (l.id === 'color' ? { ...l, values: colorsOf().map((s, i) => ({ v: i + 1, label: `${i + 1}`, color: s.color, title: `Print this area with filament ${i + 1} (${s.filament})` })) } : l))

export const paint = $state({
  layer: 'supports' as PaintLayer,
  value: 1,
  /** Brush radius, mm. */
  radius: 3,
  /** Erase instead of painting (also while holding Shift or right-dragging). */
  erase: false,
  /** Overhang angle for "Paint all overhangs", degrees from flat. */
  angle: 45,
  /** Show every paint layer, not only the one being painted. */
  showAll: false,
})

const colorOf = (layer: PaintLayer, v: number) => new THREE.Color(paintLayers().find((l) => l.id === layer)?.values.find((x) => x.v === v)?.color ?? '#ffffff')

/** World triangles and their centres for one part, cached for the length of a stroke. */
const cache = new Map<THREE.Object3D, { tris: Float32Array; cent: Float32Array }>()
function geometryOf(part: THREE.Object3D) {
  let c = cache.get(part)
  if (!c) {
    const tris = worldTriangles(part).positions
    const n = tris.length / 9
    const cent = new Float32Array(n * 3)
    for (let t = 0; t < n; t++) {
      for (let k = 0; k < 3; k++) cent[t * 3 + k] = (tris[t * 9 + k]! + tris[t * 9 + 3 + k]! + tris[t * 9 + 6 + k]!) / 3
    }
    c = { tris, cent }
    cache.set(part, c)
  }
  return c
}

function layerArray(part: THREE.Object3D, layer: PaintLayer, n: number): Uint8Array {
  const pi = partInfo(part)
  const all = (pi.paint ??= {})
  let a = all[layer]
  if (!(a instanceof Uint8Array) || a.length !== n) {
    a = new Uint8Array(n)
    all[layer] = a
  }
  return a
}

/** Paints every triangle whose centre is within the brush of the point (on the hit part only). */
function stroke(hit: SurfaceHit, erase: boolean) {
  if (partInfo(hit.part).role) return
  const { cent } = geometryOf(hit.part)
  const n = cent.length / 3
  const arr = layerArray(hit.part, paint.layer, n)
  const r2 = paint.radius * paint.radius
  const { x, y, z } = hit.point
  const v = erase ? 0 : paint.value
  const codes = partInfo(hit.part).codes?.[paint.layer]
  for (let t = 0; t < n; t++) {
    const dx = cent[t * 3]! - x, dy = cent[t * 3 + 1]! - y, dz = cent[t * 3 + 2]! - z
    if (dx * dx + dy * dy + dz * dz <= r2) {
      arr[t] = v
      if (codes) delete codes[t]
    }
  }
  // Big triangles can be wider than the brush: always paint the one under the pointer.
  if (hit.tri < n) {
    arr[hit.tri] = v
    if (codes) delete codes[hit.tri]
  }
  dirty = true
}

let dirty = false
let painting = false
let raf = 0

/** Pointer events from the viewer while the paint tool is active. */
export function onPaintSurface(kind: 'down' | 'move' | 'up' | 'hover', hit: SurfaceHit | null, e: PointerEvent) {
  const v = getViewer()
  if (!v) return
  const erase = paint.erase || e.shiftKey
  const ring = erase ? new THREE.Color('#ffffff') : colorOf(paint.layer, paint.value)
  v.setBrush(hit, paint.radius, ring)
  if (kind === 'down') {
    cache.clear()
    painting = true
  }
  if ((kind === 'down' || kind === 'move') && painting && hit) {
    stroke(hit, erase)
    if (!raf) raf = requestAnimationFrame(() => {
      raf = 0
      drawPaint()
    })
  }
  if (kind === 'up' && painting) {
    painting = false
    cache.clear()
    if (dirty) {
      dirty = false
      plateEdited()
      drawPaint()
    }
  }
}

/** Paints every downward-facing area flatter than the overhang angle on the selected model. */
export function paintOverhangs() {
  const parts = activeParts().filter((p) => !partInfo(p).role)
  const sel = parts[ws.selPart] && !partInfo(parts[ws.selPart]!).role ? [parts[ws.selPart]!] : parts
  const limit = -Math.cos(THREE.MathUtils.degToRad(90 - paint.angle))
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3()
  let count = 0
  for (const part of sel) {
    cache.delete(part)
    const { tris } = geometryOf(part)
    const n = tris.length / 9
    const arr = layerArray(part, 'supports', n)
    let minZ = Infinity
    for (let i = 2; i < tris.length; i += 3) minZ = Math.min(minZ, tris[i]!)
    for (let t = 0; t < n; t++) {
      a.fromArray(tris, t * 9)
      b.fromArray(tris, t * 9 + 3)
      c.fromArray(tris, t * 9 + 6)
      const nz = b.clone().sub(a).cross(c.clone().sub(a)).normalize().z
      const lowest = Math.min(a.z, b.z, c.z)
      if (nz < limit && lowest > minZ + 0.3 && arr[t] !== 2) {
        arr[t] = 1
        count++
      }
    }
  }
  cache.clear()
  paint.layer = 'supports'
  plateEdited()
  drawPaint()
  return count
}

/** Clears one paint layer (or all of them) on the selected model. */
export function clearPaint(layer: PaintLayer | 'all') {
  const part = activeParts()[ws.selPart]
  if (!part) return
  const pi = partInfo(part)
  if (!pi.paint && !pi.codes) return
  if (layer === 'all') {
    delete pi.paint
    delete pi.codes
  } else {
    delete pi.paint?.[layer]
    delete pi.codes?.[layer]
  }
  plateEdited()
  drawPaint()
}

/** Shows the paint on the model (the current layer, or all when showAll / not painting). */
export function drawPaint() {
  const v = getViewer()
  if (!v) return
  const pos: number[] = []
  const col: number[] = []
  const layers: PaintLayer[] = ws.tool === 'paint' && !paint.showAll ? [paint.layer] : ['color', 'seam', 'supports']
  for (const part of activeParts()) {
    const pi = partInfo(part)
    if (pi.role || (!pi.paint && !pi.codes)) continue
    const any = layers.some((l) => (pi.paint?.[l] instanceof Uint8Array && pi.paint[l]!.some((x) => x > 0)) || Object.keys(pi.codes?.[l] ?? {}).length > 0)
    if (!any) continue
    const { tris } = geometryOf(part)
    const n = tris.length / 9
    const done = new Uint8Array(n)
    const colors = new Map<string, THREE.Color>()
    const shade = (l: PaintLayer, v: number) => {
      const k = `${l}${v}`
      let c = colors.get(k)
      if (!c) colors.set(k, (c = colorOf(l, v)))
      return c
    }
    for (const l of layers) {
      // Triangles painted in several colours: each piece in its own.
      if (pi.codes?.[l] && pi.paintedOn === n)
        for (const [k, code] of Object.entries(pi.codes[l]!)) {
          const t = Number(k)
          const tree = done[t] ? null : readPaint(code)
          if (tree === null) continue
          done[t] = 1
          const at = (i: number) => [tris[t * 9 + i * 3]!, tris[t * 9 + i * 3 + 1]!, tris[t * 9 + i * 3 + 2]!] as [number, number, number]
          paintedPieces(tree, at(0), at(1), at(2), (state, a, b, c) => {
            pos.push(...a, ...b, ...c)
            const x = shade(l, state)
            for (let q = 0; q < 3; q++) col.push(x.r, x.g, x.b)
          })
        }
      const arr = pi.paint?.[l]
      if (!(arr instanceof Uint8Array) || arr.length !== n) continue
      for (let t = 0; t < n; t++) {
        if (!arr[t] || done[t]) continue
        done[t] = 1
        const c = shade(l, arr[t]!)
        for (let k = 0; k < 9; k++) pos.push(tris[t * 9 + k]!)
        for (let k = 0; k < 3; k++) col.push(c.r, c.g, c.b)
      }
    }
  }
  if (!painting) cache.clear()
  v.setOverlay(pos.length ? new Float32Array(pos) : null, new Float32Array(col))
}

// The overlay follows moves, turns and edits, and the switch to another model.
onModelChange(() => {
  cache.clear()
  queueMicrotask(drawPaint)
})
