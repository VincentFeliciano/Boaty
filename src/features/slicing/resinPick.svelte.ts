// Placing resin supports and drain holes by hand: click the model, a ring marks the spot, and the
// next slice puts a support (under the nearest downward surface there) or drills a hole there.
// After a slice every support can be edited: dragged, resized, painted on, rubbed out.
import * as THREE from 'three'
import type { SurfaceHit } from '../../engine/three/viewer'
import { getViewer, onModelChange, setTool, ws } from '../workspace/store.svelte'
import { clearResult, resin, toggleSupportView } from './resin.svelte'
import { drill } from '../model-editor/drill.svelte'

export type PickKind = 'support' | 'drain' | 'block' | 'paint' | 'rub'
interface Spot {
  x: number
  y: number
  z: number
  /** Support size: 1 = as the settings say. */
  k?: number
}
interface Points {
  supports: Spot[]
  drains: Spot[]
  blocks: Spot[]
  only: boolean
}

export const pick = $state({
  kind: null as PickKind | null,
  /** For the model these were placed on (world coordinates as it stands now). */
  modelId: null as string | null,
  supports: [] as Spot[],
  drains: [] as Spot[],
  /** Spots kept free of automatic supports. */
  blocks: [] as Spot[],
  /** `supports` is the whole set: none are added automatically (besides clearing islands). */
  only: false,
  /** Size of supports placed from now on. */
  size: 1,
  /** How wide a spot is kept free, painted or rubbed out (mm, radius). */
  blockR: 2,
  undo: 0,
})

const COLORS = { support: '#3ee08f', drain: '#3ddcff', block: '#ff4d5e' }

/** Earlier sets of points, for Undo. */
let past: Points[] = []
const now = (): Points => ({ supports: $state.snapshot(pick.supports), drains: $state.snapshot(pick.drains), blocks: $state.snapshot(pick.blocks), only: pick.only })
function remember() {
  past.push(now())
  if (past.length > 60) past.shift()
  pick.undo = past.length
}
function forget() {
  past = []
  pick.undo = 0
}
/** The model was moved or turned by `by`: its points go along. */
export function movePicks(by: THREE.Matrix4) {
  if (pick.modelId !== ws.activeId) return
  const v = new THREE.Vector3()
  const go = (list: Spot[]) => list.map((q) => ({ ...q, ...(({ x, y, z }) => ({ x, y, z }))(v.set(q.x, q.y, q.z).applyMatrix4(by)) }))
  pick.supports = go(pick.supports)
  pick.drains = go(pick.drains)
  pick.blocks = go(pick.blocks)
  forget()
}
/** Forgets the last remembered step: nothing came of it. */
function undoStep() {
  past.pop()
  pick.undo = past.length
}
export function undoPick() {
  const p = past.pop()
  pick.undo = past.length
  if (!p) return
  Object.assign(pick, p)
  changed()
}
function changed() {
  if (resin.result || resin.built) clearResult()
  draw()
}
function drop() {
  pick.supports = []
  pick.blocks = []
  pick.drains = []
  pick.only = false
  forget()
}

let watching = false
function watch() {
  if (watching) return
  watching = true
  // Points belong to their model: switching to another drops them. When it moves they go with it.
  onModelChange((change) => {
    if (change !== 'switch') return draw()
    if (!pick.supports.length && !pick.drains.length && !pick.blocks.length && !pick.only) return
    drop()
    draw()
  })
}

/** Hand-placed points for the active model, for slicing. */
export function manualPoints() {
  if (pick.modelId !== ws.activeId) return { supports: [], drains: [], blocks: [], only: false }
  return { supports: $state.snapshot(pick.supports), drains: $state.snapshot(pick.drains), blocks: pick.blocks.map((b) => ({ ...$state.snapshot(b), r: pick.blockR })), only: pick.only }
}

export function startPick(kind: PickKind) {
  watch()
  if (pick.modelId !== ws.activeId) {
    drop()
    pick.modelId = ws.activeId
  }
  pick.kind = kind
  drill.on = false
  // Pick on the model itself, not the raised stand-in shown with supports.
  if (resin.showSupports) toggleSupportView(false)
  if (ws.tool !== 'pin') setTool('pin')
  draw()
}

/** Takes over the supports on show, to edit one by one. */
export function editSupports() {
  const spots = (resin.built ?? resin.result?.support)?.spots
  if (!spots) return
  if (pick.modelId !== ws.activeId) {
    drop()
    pick.modelId = ws.activeId
  }
  remember()
  pick.supports = Array.from({ length: spots.length / 4 }, (_, i) => ({ x: spots[i * 4]!, y: spots[i * 4 + 1]!, z: spots[i * 4 + 2]!, k: spots[i * 4 + 3]! }))
  pick.only = true
  clearResult()
  startPick('support')
}

/** Back to automatic supports. */
export function automaticSupports() {
  remember()
  pick.only = false
  pick.supports = []
  changed()
}

export function stopPick() {
  pick.kind = null
  if (ws.tool === 'pin') setTool('select')
  toggleSupportView(true)
}

const gap = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
/** The support being dragged, and whether it has moved. */
let drag: { i: number; moved: boolean } | null = null
let stroke = false
let pending = 0
const soon = () => {
  if (!pending)
    pending = requestAnimationFrame(() => {
      pending = 0
      draw()
    })
}

export function onResinPick(kind: 'down' | 'move' | 'up' | 'hover', hit: SurfaceHit | null) {
  const v = getViewer()
  if (!v || !pick.kind) return
  const wide = pick.kind === 'block' || pick.kind === 'paint' || pick.kind === 'rub'
  v.setBrush(hit, pick.kind === 'drain' ? 1.5 : wide ? pick.blockR : 0.6)
  const p: Spot | null = hit ? { x: hit.point.x, y: hit.point.y, z: hit.point.z } : null
  if (kind === 'up') {
    // A click on a ring without dragging leaves it be: only rubbing out removes supports.
    if (drag && !drag.moved) undoStep()
    drag = null
    stroke = false
    return
  }
  if (!p) return
  if (kind === 'move') {
    if (drag) {
      const d = pick.supports[drag.i]!
      if (!drag.moved && gap(d, p) < 0.4) return
      drag.moved = true
      pick.supports[drag.i] = { ...p, k: d.k }
      if (resin.result || resin.built) clearResult()
      soon()
    } else if (stroke) brush(p)
    return
  }
  if (kind !== 'down') return
  remember()
  if (pick.kind === 'paint' || pick.kind === 'rub') {
    stroke = true
    brush(p)
    return
  }
  const list = pick.kind === 'support' ? pick.supports : pick.kind === 'block' ? pick.blocks : pick.drains
  const reach = pick.kind === 'drain' ? 1.5 : 0.8
  let near = -1
  list.forEach((q, i) => {
    if (gap(q, p) < reach && (near < 0 || gap(q, p) < gap(list[near]!, p))) near = i
  })
  if (near >= 0 && pick.kind === 'support') {
    drag = { i: near, moved: false }
    return
  }
  if (near >= 0) list.splice(near, 1)
  else if (pick.kind === 'support') pick.supports.push({ ...p, k: pick.size })
  else if (pick.kind === 'block') pick.blocks.push(p)
  else if (pick.drains.length < 4) pick.drains.push(p)
  changed()
}

/** Painting puts supports the set spacing apart under the brush; rubbing takes them away. */
function brush(p: Spot) {
  if (pick.kind === 'rub') {
    const left = pick.supports.filter((q) => gap(q, p) > pick.blockR)
    if (left.length === pick.supports.length) return
    pick.supports = left
  } else {
    const step = Math.max(0.6, resin.supports.spacing)
    let added = false
    for (const q of getViewer()?.surfaceNear(p, pick.blockR, step) ?? [])
      if (pick.supports.length < 6000 && !pick.supports.some((s) => gap(s, q) < step * 0.8)) {
        pick.supports.push({ ...q, k: pick.size })
        added = true
      }
    if (!added) return
  }
  if (resin.result || resin.built) clearResult()
  soon()
}

export function clearPicks(kind: 'support' | 'drain' | 'block') {
  remember()
  if (kind === 'support') pick.supports = []
  else if (kind === 'block') pick.blocks = []
  else pick.drains = []
  changed()
}

export function draw() {
  getViewer()?.setPins([
    ...pick.supports.map((p) => ({ x: p.x, y: p.y, z: p.z, color: (p.k ?? 1) > 1.2 ? '#f0b429' : (p.k ?? 1) < 0.9 ? '#9be7ff' : COLORS.support })),
    ...pick.drains.map((p) => ({ ...p, color: COLORS.drain, big: true })),
    ...pick.blocks.map((p) => ({ ...p, color: COLORS.block, big: true })),
  ])
}
