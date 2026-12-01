// Placing resin supports and drain holes by hand: click the model, a ring marks the spot, and the
// next slice puts a support (under the nearest downward surface there) or drills a hole there.
import type { SurfaceHit } from '../../engine/three/viewer'
import { getViewer, onModelChange, setTool, ws } from '../workspace/store.svelte'
import { clearResult, resin, toggleSupportView } from './resin.svelte'

export type PickKind = 'support' | 'drain' | 'block'

export const pick = $state({
  kind: null as PickKind | null,
  /** For the model these were placed on (world coordinates as it stands now). */
  modelId: null as string | null,
  supports: [] as { x: number; y: number; z: number }[],
  drains: [] as { x: number; y: number; z: number }[],
  /** Spots kept free of automatic supports. */
  blocks: [] as { x: number; y: number; z: number }[],
  /** How wide a spot is kept free (mm, radius). */
  blockR: 2,
})

const COLORS: Record<PickKind, string> = { support: '#3ee08f', drain: '#3ddcff', block: '#ff4d5e' }

let watching = false
function watch() {
  if (watching) return
  watching = true
  // Points belong to the model where it stood: moving or switching it drops them.
  onModelChange(() => {
    if (!pick.supports.length && !pick.drains.length && !pick.blocks.length) return
    pick.supports = []
    pick.blocks = []
    pick.drains = []
    draw()
  })
}

/** Hand-placed points for the active model, for slicing. */
export function manualPoints() {
  if (pick.modelId !== ws.activeId) return { supports: [], drains: [], blocks: [] }
  return { supports: $state.snapshot(pick.supports), drains: $state.snapshot(pick.drains), blocks: pick.blocks.map((b) => ({ ...$state.snapshot(b), r: pick.blockR })) }
}

export function startPick(kind: PickKind) {
  watch()
  if (pick.modelId !== ws.activeId) {
    pick.supports = []
    pick.drains = []
    pick.blocks = []
    pick.modelId = ws.activeId
  }
  pick.kind = kind
  // Pick on the model itself, not the raised stand-in shown with supports.
  if (resin.showSupports) toggleSupportView(false)
  if (ws.tool !== 'pin') setTool('pin')
  draw()
}

export function stopPick() {
  pick.kind = null
  if (ws.tool === 'pin') setTool('select')
}

export function onResinPick(kind: 'down' | 'move' | 'up' | 'hover', hit: SurfaceHit | null) {
  const v = getViewer()
  if (!v || !pick.kind) return
  v.setBrush(hit, pick.kind === 'drain' ? 1.5 : pick.kind === 'block' ? pick.blockR : 0.6)
  if (kind !== 'down' || !hit) return
  const p = { x: hit.point.x, y: hit.point.y, z: hit.point.z }
  // Clicking an existing ring removes it.
  const list = pick.kind === 'support' ? pick.supports : pick.kind === 'block' ? pick.blocks : pick.drains
  const near = list.findIndex((q) => Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z) < (pick.kind === 'drain' ? 1.5 : 0.8))
  if (near >= 0) list.splice(near, 1)
  else if (pick.kind === 'support') pick.supports.push(p)
  else if (pick.kind === 'block') pick.blocks.push(p)
  else if (pick.drains.length < 4) pick.drains.push(p)
  if (resin.result) clearResult()
  draw()
}

export function clearPicks(kind: PickKind) {
  if (kind === 'support') pick.supports = []
  else if (kind === 'block') pick.blocks = []
  else pick.drains = []
  if (resin.result) clearResult()
  draw()
}

export function draw() {
  getViewer()?.setPins([
    ...pick.supports.map((p) => ({ ...p, color: COLORS.support })),
    ...pick.drains.map((p) => ({ ...p, color: COLORS.drain, big: true })),
    ...pick.blocks.map((p) => ({ ...p, color: COLORS.block, big: true })),
  ])
}
