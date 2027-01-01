// Hollowing a model for resin, seen at once: the inside is worked out, the model builds up layer by
// layer around it, and a slider goes through the layers. Then air and drain holes are placed by hand
// anywhere there is hollow behind the surface, or by "Anti-suction holes" at the lowest spots.
import * as THREE from 'three'
import type { SurfaceHit } from '../../engine/three/viewer'
import type { InsideGrid } from '../../engine/resin/inside'
import type { Vec, Vent } from '../../engine/resin/vents'
import { cancelResin, runResin } from '../../engine/resin/runResin'
import { engineJob } from '../../engine/choice'
import { activeParts, exportActive, getViewer, onModelChange, ws } from '../workspace/store.svelte'
import { hollowJob, resin, resinPrinter, clearResult } from './resin.svelte'

/** A placed hole: where it was put on the surface, and which way it goes in. */
interface Hole extends Vent {
  p: Vec
  dir: Vec
}

export const hollow = $state({
  busy: false,
  progress: 0,
  error: null as string | null,
  playing: false,
  /** The inside on show, or null before hollowing. */
  done: null as null | { savedMm3: number; solidMm3: number; holes: number; blocked: number; cavity: boolean; height: number; layers: number; best: number },
  /** Settings it was made with. */
  key: '',
  /** Layer on the slider (0-based). */
  layer: 0,
  holes: [] as Hole[],
  /** What came of the last try at placing holes. */
  note: null as string | null,
  noteBad: false,
  /** Working out anti-suction holes. */
  venting: false,
})

let modelId: string | null = null
let grid: InsideGrid | null = null
let lows: Vec[] = []
let place: THREE.Matrix4 | null = null
/** Goes up with every change that makes work under way pointless. */
let turn = 0

/** Everything the inside depends on besides the model; the holes' size is their own. */
const settingsKey = () => {
  const { diameter: _d, holes: _h, drain: _n, ...rest } = hollowJob()
  return JSON.stringify([rest, resin.settings.layerHeight])
}
export const hollowStale = () => !!hollow.done && hollow.key !== settingsKey()

const raised = () => !!resin.built || resin.supports.enabled

function where(): THREE.Matrix4 | null {
  const parts = activeParts()
  if (parts.length !== 1) return null
  parts[0]!.updateWorldMatrix(true, false)
  return parts[0]!.matrixWorld.clone()
}

/** Holes placed for the active model, for slicing. */
export function holesNow(): Vent[] {
  return modelId === ws.activeId ? hollow.holes.map(({ a, b, r }) => ({ a: [...a] as Vec, b: [...b] as Vec, r })) : []
}

function drawHoles() {
  getViewer()?.setHoles(resin.hollow.enabled ? holesNow() : [])
}

/** Takes the inside away (the model or its settings are no longer the same). */
function forget(holesToo: boolean) {
  turn++
  grid = null
  lows = []
  hollow.done = null
  hollow.playing = false
  if (holesToo) hollow.holes = []
  hollow.note = null
  const v = getViewer()
  v?.stopPrinted()
  v?.setPrintedTo(null)
  v?.setInside(null)
  drawHoles()
}

let watching = false
function watch() {
  if (watching) return
  watching = true
  onModelChange((change) => {
    if (!hollow.done && !hollow.holes.length && !hollow.busy) return
    if (change === 'switch') return forget(true)
    const now = where()
    const was = place
    place = now
    if (!now || !was) return forget(true)
    const by = now.clone().multiply(was.clone().invert())
    const still = by.elements.every((x, i) => Math.abs(x - (i % 5 === 0 ? 1 : 0)) < 1e-6)
    // Same place but changed: its shape was edited, so nothing placed on it holds any more.
    if (still) return forget(true)
    // Moved or turned: the holes go along, the inside is worked out again when asked.
    const go = (p: Vec): Vec => new THREE.Vector3(...p).applyMatrix4(by).toArray() as Vec
    const turned = (d: Vec): Vec => new THREE.Vector3(...d).transformDirection(by).toArray() as Vec
    hollow.holes = hollow.holes.map((h) => ({ a: go(h.a), b: go(h.b), r: h.r, p: go(h.p), dir: turned(h.dir) }))
    forget(false)
  })
}

/** Hollows the model and plays it. */
export async function runHollow() {
  const stl = exportActive('stl')
  if (!stl || hollow.busy || resin.slicing || resin.building) return
  watch()
  if (modelId !== ws.activeId) hollow.holes = []
  forget(false)
  modelId = ws.activeId
  place = where()
  resin.hollow.enabled = true
  const mine = turn
  const key = settingsKey()
  hollow.busy = true
  hollow.progress = 0
  hollow.error = null
  try {
    const out = await runResin(
      { kind: 'hollow', stl, printer: $state.snapshot(resinPrinter()), settings: $state.snapshot(resin.settings), softwareVersion: '', hollow: { ...hollowJob(), raised: raised() }, ...engineJob() },
      (p) => (hollow.progress = p),
    )
    if (mine !== turn) return
    grid = out.grid
    lows = out.lows
    hollow.key = key
    hollow.done = { savedMm3: out.savedMm3, solidMm3: out.solidMm3, holes: out.holes, blocked: out.blocked, cavity: !!out.mesh, height: out.height, layers: Math.max(1, Math.round(out.height / resin.settings.layerHeight)), best: 0 }
    if (out.grid) hollow.done.best = widest(out.grid)
    if (!out.mesh) return
    getViewer()?.setInside(out.mesh)
    refit()
    hollow.busy = false
    await playHollow()
  } catch (err) {
    if ((err as Error).message !== 'canceled') hollow.error = (err as Error).message
  } finally {
    hollow.busy = false
  }
}

export function cancelHollow() {
  turn++
  cancelResin()
}

/** Where most is left empty, as a share of the height. */
function widest(g: InsideGrid): number {
  let best = 0
  let at = 0
  for (let l = 0; l < g.layers; l++) {
    let bits = 0
    for (let w = 0; w < g.words; w++) for (let v = g.inner[l * g.words + w]!; v; v &= v - 1) bits++
    if (bits > best) {
      best = bits
      at = l
    }
  }
  return at / g.layers
}

/** Builds the model up layer by layer, then stays cut where the inside shows most. */
export async function playHollow() {
  const v = getViewer()
  const d = hollow.done
  if (!v || !d?.cavity) return
  hollow.playing = true
  // Proxied by Svelte, so compare what is there now, not `d` itself.
  const mine = turn
  const top = await v.playPrinted(5000, (h) => (hollow.layer = Math.max(0, Math.min(d.layers - 1, Math.floor(((h - v.raisedBy()) / d.height) * d.layers)))))
  hollow.playing = false
  if (top && turn === mine) showHollowLayer(Math.floor(d.best * d.layers))
}

export function stopHollow() {
  getViewer()?.stopPrinted()
}

export function showHollowLayer(n: number) {
  const d = hollow.done
  if (!d) return
  hollow.layer = Math.max(0, Math.min(d.layers - 1, n))
  if (resin.cut3d) getViewer()?.setPrintedTo((getViewer()?.raisedBy() ?? 0) + ((hollow.layer + 1) / d.layers) * d.height)
}

/** Back to the whole model (leaving the panel, slicing, placing holes). */
export function hideHollow() {
  const v = getViewer()
  v?.stopPrinted()
  v?.setPrintedTo(null)
}

export function removeHollow() {
  if (hollow.busy) cancelHollow()
  forget(true)
  resin.hollow.enabled = false
  localStorage.setItem('boaty.resinHollow', JSON.stringify(resin.hollow))
  clearResult()
  drawHoles()
}

/** The layer on the slider as a picture: the model white, what is left empty dark. */
export function paintHollowLayer(c: HTMLCanvasElement) {
  const d = hollow.done
  const g = c.getContext('2d')
  if (!grid || !d || !g) return
  const { nx, ny, words, layers, whole, inner } = grid
  if (c.width !== nx || c.height !== ny) {
    c.width = nx
    c.height = ny
  }
  const l = Math.min(layers - 1, Math.floor(((hollow.layer + 0.5) / d.layers) * layers))
  const img = g.createImageData(nx, ny)
  const px = new Uint32Array(img.data.buffer)
  const [solid, empty, none] = [0xffffffff, 0xff8a5f2e, 0xff000000]
  for (let i = 0; i < nx * ny; i++) {
    const w = l * words + (i >> 5)
    const bit = 1 << (i & 31)
    px[i] = inner[w]! & bit ? empty : whole[w]! & bit ? solid : none
  }
  g.putImageData(img, 0, 0)
}
/** Width over height of that picture as printed. */
export const layerShape = () => (grid ? Math.abs((grid.nx * grid.step[0]) / (grid.ny * grid.step[1])) : 1)

// ---- Holes

const holeR = () => Math.max(0.5, resin.hollow.diameter / 2)
/** Holes go through the wall and no deeper than makes sense for it. */
const reach = () => Math.max(resin.hollow.wall, resin.hollow.wallTop ?? 0, resin.hollow.solidBase ?? 0) * 2.5 + 2

function say(text: string | null, bad = false) {
  hollow.note = text
  hollow.noteBad = bad
}

/** The hole that goes in at `p`, or why there can't be one. Straight in where it can, else the shortest way. */
function holeAt(p: Vec, inward: Vec, r: number): Hole | string {
  const v = getViewer()
  if (!v) return ''
  const from = new THREE.Vector3(...p)
  const straight = v.insideFrom(from, new THREE.Vector3(...inward), reach())
  const way = straight ?? v.insideFrom(from, null, reach())
  if (!way) return 'No hollow behind this spot.'
  // The nearest way in must still go into the model, not out over an edge.
  if (!straight && way.dir.dot(new THREE.Vector3(...inward)) < 0.35) return 'No hollow behind this spot.'
  if (!raised() && place) {
    const low = from.z - bottom()
    if (low < 0.05 || low < r * Math.hypot(way.dir.x, way.dir.y) * 0.98) return 'Too low: the plate would close this hole. Go a little higher, or add supports.'
  }
  const at = (d: number): Vec => from.clone().addScaledVector(way.dir, d).toArray() as Vec
  return { p, dir: way.dir.toArray() as Vec, a: at(way.depth + Math.max(0.3, r * 0.5)), b: at(-Math.max(0.2, r * 0.25)), r }
}
const bottom = () => new THREE.Box3().setFromObject(activeParts()[0]!, true).min.z

/** After hollowing again: each hole has to reach the new inside. */
function refit() {
  if (!hollow.holes.length) return
  const kept = hollow.holes.map((h) => holeAt(h.p, h.dir, h.r)).filter((h): h is Hole => typeof h !== 'string')
  const lost = hollow.holes.length - kept.length
  hollow.holes = kept
  if (lost) say(`${lost} hole${lost === 1 ? ' was' : 's were'} taken away: no hollow behind ${lost === 1 ? 'it' : 'them'} any more.`, true)
  drawHoles()
}

function holesChanged() {
  if (resin.result) clearResult()
  drawHoles()
}

export function onHolePick(kind: 'down' | 'move' | 'up' | 'hover', hit: SurfaceHit | null) {
  const v = getViewer()
  if (!v) return
  v.setBrush(hit, holeR())
  if (kind !== 'down' || !hit) return
  const p = hit.point.toArray() as Vec
  const near = hollow.holes.findIndex((h) => Math.hypot(h.p[0] - p[0], h.p[1] - p[1], h.p[2] - p[2]) < Math.max(1, h.r * 1.2))
  if (near >= 0) {
    hollow.holes.splice(near, 1)
    say(null)
    return holesChanged()
  }
  if (!hollow.done?.cavity) return say('Hollow the model first.', true)
  const made = holeAt(p, hit.normal.clone().negate().toArray() as Vec, holeR())
  if (typeof made === 'string') return say(made, true)
  hollow.holes.push(made)
  say(null)
  holesChanged()
}

export function clearHoles() {
  hollow.holes = []
  say(null)
  holesChanged()
}

/** One hole at the lowest workable point of every pocket, so air gets in from its first layers on. */
export async function antiSuction() {
  const stl = exportActive('stl')
  if (!stl || !hollow.done?.cavity || hollowStale() || hollow.venting) return
  const mine = turn
  hollow.venting = true
  say(null)
  try {
    const r = holeR()
    const out = await runResin({ kind: 'vents', stl, printer: $state.snapshot(resinPrinter()), settings: $state.snapshot(resin.settings), softwareVersion: '', drain: { at: lows.map((q) => [...q] as Vec), r, onPlate: !raised() }, ...engineJob() }, () => {})
    if (mine !== turn) return
    let added = 0
    let had = 0
    const old = hollow.holes.slice()
    for (const v of out) {
      if (!v) continue
      const dir = new THREE.Vector3(...v.a).sub(new THREE.Vector3(...v.b)).normalize()
      const p = new THREE.Vector3(...v.b).addScaledVector(dir, 0.1)
      if (old.some((h) => Math.hypot(h.p[0] - p.x, h.p[1] - p.y, h.p[2] - p.z) < h.r + r)) {
        had++
        continue
      }
      hollow.holes.push({ a: v.a, b: p.clone().addScaledVector(dir, -Math.max(0.2, r * 0.25)).toArray() as Vec, r, p: p.toArray() as Vec, dir: dir.toArray() as Vec })
      added++
    }
    const missed = out.filter((v) => !v).length
    const parts = []
    if (added) parts.push(`${added} hole${added === 1 ? '' : 's'} added, at the lowest point of ${lows.length === 1 ? 'the hollow' : 'each pocket'}.`)
    else if (had) parts.push('Already open at the lowest point.')
    if (missed) parts.push(`${missed} pocket${missed === 1 ? '' : 's'} could not be opened: the walls there are too thick. Tilt the model or place a hole by hand.`)
    say(parts.join(' ') || 'Nothing here seals against the film.', missed > 0 && !added)
    holesChanged()
  } catch (err) {
    if ((err as Error).message !== 'canceled') say((err as Error).message, true)
  } finally {
    hollow.venting = false
  }
}
