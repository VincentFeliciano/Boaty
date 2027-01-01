import { BIG_PREVIEW, decodeLayer, setGooPreviews, SMALL_PREVIEW } from '../../engine/resin/goo'
import { DEFAULT_RESIN, mirrorOldSettings, withResinDefaults, formatOf, RESIN_FORMATS, RESIN_PRINTERS, type ResinPrinter, type ResinSettings } from '../../engine/resin/printers'
import { gooToCtb } from '../../engine/resin/ctb'
import { gooToAnycubic, isAnycubic } from '../../engine/resin/anycubic'
import { cancelResin, runResin } from '../../engine/resin/runResin'
import type { ReadySupports, Took } from '../../engine/resin/pipeline'
import type { HollowSettings, ResinCupAt, ResinIsland } from '../../engine/resin/slice'
import { DEFAULT_SUPPORTS, SUPPORT_PRESETS, spacingFor, type SupportPreset, type SupportSettings } from '../../engine/resin/supports'
import { dabLayer, islandsOn, layerImage, litPixels, removeIsland, type Dab, type LayerGeometry } from '../../engine/resin/edit'
import type { Vent } from '../../engine/resin/vents'
import { printability, type Printability } from '../../engine/resin/printability'
import type { CleanSide, OrientGoal, ResinOrient } from '../../engine/resin/orient'
import { boostChange, type Boost, type BoostChange } from '../../engine/resin/boosts'
import { supportedStl } from '../../engine/exporters/supportedStl'
import * as THREE from 'three'
import { engines, noteTime } from '../../app/engines.svelte'
import { engineJob } from '../../engine/choice'
import { updates } from '../../app/updates.svelte'
import { printCost } from '../../app/costs.svelte'
import { recordPrint } from '../history/history.svelte'
import { hideHollow, holesNow } from './hollow.svelte'
import { clearPicks, manualPoints, movePicks, pick } from './resinPick.svelte'
import { activeModel, BED, exportActive, getViewer, onModelChange, activeParts, selectedPartId, selectedTriangles, setBed, turnBy, ws } from '../workspace/store.svelte'

// Resin (MSLA) slicing: Boaty's own slicer. It slices to Elegoo .goo, and converts to the printer's
// own format (Chitubox .ctb) when the file is saved or sent.

/** The steps of the resin panel. */
export type ResinStep = 'setup' | 'model' | 'supports' | 'print'

export type SliceMode = 'fdm' | 'resin'

const savedSettings = load('boaty.resinSettings', { ...DEFAULT_RESIN })
const savedProfiles = load<Record<string, ResinSettings>>('boaty.resinProfiles', {})
if (!localStorage.getItem('boaty.resinMirrorFixed')) {
  mirrorOldSettings(savedSettings, savedProfiles)
  localStorage.setItem('boaty.resinSettings', JSON.stringify(savedSettings))
  localStorage.setItem('boaty.resinProfiles', JSON.stringify(savedProfiles))
  localStorage.setItem('boaty.resinMirrorFixed', '1')
}

const CUSTOM: ResinPrinter = { id: 'custom', name: 'Custom resin printer', resX: 11520, resY: 5120, sizeX: 218.88, sizeY: 122.88, sizeZ: 220 }

function load<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key)
    return v ? { ...fallback, ...JSON.parse(v) } : fallback
  } catch {
    return fallback
  }
}

export interface ResinResult {
  layers: number
  printSeconds: number
  volumeMm3: number
  weightG: number
  bytes: number
  size: { x: number; y: number; z: number }
  printer: ResinPrinter
  modelId: string | null
  name: string
  islands: ResinIsland[]
  islandCount: number
  /** For the exposure test print: each piece's exposure, left to right. */
  test?: number[]
  support?: { count: number; onModel: number; missed: number; cut: number; lift: number; fixes: number; spots: Float32Array; tip: number; load: number; starter: boolean; kept: number; ledges: number; longRuns: number; narrow: boolean }
  /** Middle of the print and its bottom, in the model's coordinates. */
  origin: { cx: number; cy: number; minZ: number }
  mirror: boolean
  layerHeight: number
  bottomLayers: number
  cups: ResinCupAt[]
  areas: number[]
  check?: Printability
  hollow?: { savedMm3: number; holes: number; blocked: number; cavity: boolean; drain: boolean }
}

export interface HollowChoice extends HollowSettings {
  enabled: boolean
}
const DEFAULT_HOLLOW: HollowChoice = { enabled: false, wall: 2, wallTop: 0, drain: true, diameter: 3, holes: 2, infill: 'none', infillCell: 6, infillBar: 1, detail: 'normal', solidBase: 0 }

/** Supports added but not sliced yet. */
export interface BuiltSupports {
  modelId: string | null
  count: number
  onModel: number
  missed: number
  /** Taken out because every way to them ran through the model. */
  cut: number
  lift: number
  fixes: number
  spots: Float32Array
  load: number
  starter: boolean
  kept: number
  ledges: number
  longRuns: number
  narrow: boolean
}

export const resin = $state({
  step: (['setup', 'model', 'supports', 'print'].find((x) => x === localStorage.getItem('boaty.resinStep')) ?? 'setup') as ResinStep,
  /** Supports on show from "Add supports", whether they are being made, and whether a change put them out of date. */
  built: null as BuiltSupports | null,
  building: false,
  outdated: false,
  mode: (localStorage.getItem('boaty.sliceMode') === 'resin' ? 'resin' : 'fdm') as SliceMode,
  printerId: localStorage.getItem('boaty.resinPrinter') ?? RESIN_PRINTERS[1]!.id,
  custom: load('boaty.resinCustom', CUSTOM),
  settings: savedSettings,
  supports: { ...DEFAULT_SUPPORTS, ...load<Partial<SupportSettings>>('boaty.resinSupports', {}) } as SupportSettings,
  hollow: { ...DEFAULT_HOLLOW, ...load<Partial<HollowChoice>>('boaty.resinHollow', {}) } as HollowChoice,
  /** Saving the model with its supports as one STL, where it went, and what went wrong. */
  exportingStl: false,
  stlSaved: null as { path: string; verified: boolean } | null,
  stlError: null as string | null,
  /** Draw the supports in the 3D view, on the printer's build platform. */
  showSupports: true,
  slicing: false,
  progress: 0,
  error: null as string | null,
  result: null as ResinResult | null,
  /** The picture the printer shows for this file. */
  thumb: null as string | null,
  saving: false,
  /** Share of the file written so far; null before the writing starts. */
  saved: null as number | null,
  savedPath: null as string | null,
  saveError: null as string | null,
  layer: 0,
  /** The 3D view follows the layer slider. */
  cut3d: true,
  layerUrl: null as string | null,
  /** Layer preview: zoom, drawn large, and how many edits were made by hand. */
  layerZoom: 1,
  layerBig: false,
  layerEdits: 0,
  /** Drain holes added at suction cups and sealed hollows, and whether they are being worked out. */
  vents: 0,
  venting: false,
  ventNote: null as string | null,
  /** Island picked in the list (index into result.islands), or -1. */
  island: -1,
  /** Elegoo printer to send to over Wi-Fi. */
  sendTo: localStorage.getItem('boaty.resinSendTo') ?? '',
  startPrint: true,
  sending: false,
  sendResult: null as { ok: boolean; detail: string } | null,
  /** Extra supports added under islands (for the current model). */
  islandSupports: 0,
  /** Saved support set-ups: name → every support and raft setting. */
  supportProfiles: load<Record<string, SupportSettings>>('boaty.resinSupportProfiles', {}),
  supportProfile: localStorage.getItem('boaty.resinSupportProfile') ?? '',
  /** Ways up found by auto-orient, best first. */
  orient: {
    goal: (localStorage.getItem('boaty.resinOrientGoal') ?? 'balanced') as OrientGoal,
    clean: 'none' as CleanSide,
    busy: false,
    error: null as string | null,
    /** The part these belong to, and which one it stands in now (-1 = as it was). */
    partId: null as string | null,
    choices: [] as ResinOrient[],
    now: null as Omit<ResinOrient, 'score'> | null,
    picked: -1,
  },
  /** What the one-click "Get it ready" is doing. */
  auto: null as string | null,
  /** Saved resin profiles: name → exposure settings. */
  profiles: savedProfiles,
  profile: localStorage.getItem('boaty.resinProfile') ?? '',
  /** One-click boosts that are on: what each changed, from what to what. */
  boosts: load<Partial<Record<Boost, { before: BoostChange; after: BoostChange }>>>('boaty.resinBoosts', {}),
})

export function goStep(step: ResinStep) {
  resin.step = step
  localStorage.setItem('boaty.resinStep', step)
}

export function chooseSendTo(id: string) {
  resin.sendTo = id
  localStorage.setItem('boaty.resinSendTo', id)
}

/** Uploads the sliced file to an Elegoo printer over Wi-Fi (and starts it when asked). */
export async function sendResin(printerId: string, printerName: string) {
  const r = resin.result
  if (!parts || !r) return
  resin.sending = true
  resin.sendResult = null
  try {
    await nextFrame()
    const file = printFile(r, parts)
    resin.sendResult = await window.api.resin.send({ printerId, name: file.name, parts: file.parts, start: resin.startPrint })
    if (resin.sendResult.ok) {
      const s = resin.settings
      void recordPrint({
        name: r.test ? `Exposure test (${r.test.join(' / ')} s)` : (activeModel()?.name ?? `${r.name}.stl`),
        kind: 'resin',
        how: 'sent',
        printer: printerName,
        seconds: r.printSeconds,
        grams: r.weightG,
        ml: r.volumeMm3 / 1000,
        cost: printCost('resin', r.volumeMm3 / 1000, r.printSeconds)?.total ?? null,
        settings: `${s.layerHeight} mm layers · ${s.exposure} s / ${s.bottomExposure} s × ${s.bottomLayers}`,
      })
    }
  } catch (err) {
    resin.sendResult = { ok: false, detail: (err as Error).message }
  } finally {
    resin.sending = false
  }
}

/** The finished file, kept out of reactive state (it can be hundreds of MB). */
let parts: Uint8Array[] | null = null
/** Previews used for the last slice, for formats that are made at save time. */
let lastPreviews: { small?: Uint8ClampedArray; big?: Uint8ClampedArray } = {}

/** The sliced file, ready to save. */
export const resinFile = () => (parts && resin.result ? printFile(resin.result, parts) : null)

/** The sliced file in the chosen printer's format, with its name. */
function printFile(r: ResinResult, gooParts: Uint8Array[]): { name: string; parts: Uint8Array[] } {
  const format = formatOf(r.printer)
  const name = `${r.name}.${RESIN_FORMATS[format].ext}`
  if (format === 'goo') return { name, parts: gooParts }
  const make = isAnycubic(format) ? (g: Uint8Array[], h: Parameters<typeof gooToCtb>[1]) => gooToAnycubic(g, h, format) : gooToCtb
  const out = make(gooParts, {
    printer: r.printer,
    settings: $state.snapshot(resin.settings),
    layers: r.layers,
    printSeconds: r.printSeconds,
    volumeMm3: r.volumeMm3,
    weightG: r.weightG,
    smallPreview: lastPreviews.small,
    bigPreview: lastPreviews.big,
    softwareVersion: updates.state?.current ?? 'dev',
    date: new Date(),
  })
  return { name, parts: out }
}

/** Lets the "Saving…" spinner show before a long conversion runs. */
const nextFrame = () => new Promise((r) => setTimeout(r, 30))
/** Build volume to put back when leaving resin mode. */
let fdmBed: { x: number; y: number; z: number } | null = null
/** The model's transform when it was sliced, so island rings follow it in the 3D view. */
let slicedAt: import('three').Matrix4 | null = null

export function resinPrinter(): ResinPrinter {
  return resin.printerId === 'custom' ? resin.custom : (RESIN_PRINTERS.find((p) => p.id === resin.printerId) ?? RESIN_PRINTERS[0]!)
}

function persist() {
  localStorage.setItem('boaty.resinPrinter', resin.printerId)
  localStorage.setItem('boaty.resinCustom', JSON.stringify(resin.custom))
  localStorage.setItem('boaty.resinSettings', JSON.stringify(resin.settings))
  localStorage.setItem('boaty.resinSupports', JSON.stringify(resin.supports))
  localStorage.setItem('boaty.resinHollow', JSON.stringify(resin.hollow))
}

/** Shows the resin printer's plate in the 3D view and checks the model against it. */
function applyBed() {
  const p = resinPrinter()
  setBed(p.sizeX, p.sizeY, p.sizeZ)
}

export function setMode(mode: SliceMode) {
  if (mode === resin.mode) return
  resin.mode = mode
  localStorage.setItem('boaty.sliceMode', mode)
  if (mode === 'resin') {
    fdmBed = { x: BED.x, y: BED.y, z: BED.z }
    localStorage.setItem('boaty.fdmBed', JSON.stringify(fdmBed))
    applyBed()
  } else {
    const saved = fdmBed ?? load<{ x: number; y: number; z: number } | null>('boaty.fdmBed', null)
    if (saved) setBed(saved.x, saved.y, saved.z)
  }
}

/** Set while auto-orient turns the model itself, so its list of choices stays. */
let turning = false

let watching = false
/** Called when the Slice tab opens in resin mode (e.g. after a restart). */
export function initResin() {
  if (resin.mode === 'resin') applyBed()
  if (!watching) {
    watching = true
    // A sliced file with supports or hollowing belongs to the model as it was: drop it on any edit.
    onModelChange((change) => {
      if (change === 'switch') return switchModel()
      followModel()
      dropVents()
      if (!turning) {
        resin.orient.choices = []
        resin.orient.picked = -1
      }
      if (resin.built || (resin.result && (resin.result.support || resin.result.hollow))) clearResult()
    })
  }
}

export function choosePrinter(id: string) {
  resin.printerId = id
  persist()
  applyBed()
  clearResult()
}

export function setCustom<K extends keyof ResinPrinter>(key: K, value: ResinPrinter[K]) {
  resin.custom[key] = value
  persist()
  if (resin.printerId === 'custom') applyBed()
  clearResult()
}

export function setSetting<K extends keyof ResinSettings>(key: K, value: ResinSettings[K]) {
  resin.settings[key] = value
  persist()
  clearResult()
}

/** Island supports for the current model: x, y and height above its lowest point. */
let islandSupports: { modelId: string | null; points: { x: number; y: number; dz: number }[] } | null = null

/** Adds a support under every island the last slice found, then slices again. */
export async function supportIslands() {
  const r = resin.result
  if (!r || !r.islands.length) return
  const lift = r.support?.lift ?? 0
  const h = resin.settings.layerHeight
  const points = r.islands.map((i) => ({ x: i.x, y: i.y, dz: (i.layer + 0.5) * h - lift }))
  const keep = islandSupports && islandSupports.modelId === ws.activeId ? islandSupports.points : []
  islandSupports = { modelId: ws.activeId, points: [...keep, ...points] }
  resin.islandSupports = islandSupports.points.length
  if (!resin.supports.enabled) setSupport('enabled', true)
  await sliceResinModel()
}

export function clearIslandSupports() {
  islandSupports = null
  resin.islandSupports = 0
  clearResult()
}

/** Thickness: sets only the size of the supports (tip, post, tip length), never how many. */
export function applySupportPreset(id: SupportPreset) {
  const p = SUPPORT_PRESETS[id]
  resin.supports.tip = p.tip
  resin.supports.shaft = p.shaft
  resin.supports.tipLength = p.tipLength
  persist()
  clearResult()
}

/**
 * The thickness the supports match, and whether exactly. Settings from before thickness and
 * density were apart match on tip size alone: the nearest thickness.
 */
export function supportPresetOf(s: SupportSettings): { id: SupportPreset; exact: boolean } {
  let best: SupportPreset = 'medium'
  for (const [id, p] of Object.entries(SUPPORT_PRESETS)) {
    if (p.tip === s.tip && p.shaft === s.shaft && p.tipLength === s.tipLength) return { id: id as SupportPreset, exact: true }
    if (Math.abs(p.tip - s.tip) < Math.abs(SUPPORT_PRESETS[best].tip - s.tip)) best = id as SupportPreset
  }
  return { id: best, exact: false }
}

/** Density 1 to 10: sets only how many supports there are, through their spacing. */
export function setDensity(level: number) {
  setSupport('spacing', spacingFor(level))
}

// ---- One-click boosts: extra adhesion, extra support ----

/** A boost is on while something it set still has the value it set. */
export function boostOn(b: Boost): boolean {
  const on = resin.boosts[b]
  if (!on) return false
  const s = resin.settings as unknown as Record<string, unknown>, sup = resin.supports as unknown as Record<string, unknown>
  return Object.entries(on.after.settings).some(([k, v]) => s[k] === v) || Object.entries(on.after.supports).some(([k, v]) => sup[k] === v)
}

/** Turns a boost on, or off again: off puts back whatever it changed that wasn't changed since. */
export function toggleBoost(b: Boost) {
  const s = resin.settings as unknown as Record<string, unknown>, sup = resin.supports as unknown as Record<string, unknown>
  if (boostOn(b)) {
    const { before, after } = resin.boosts[b]!
    for (const [k, v] of Object.entries(after.settings)) if (s[k] === v) s[k] = before.settings[k as keyof ResinSettings]
    for (const [k, v] of Object.entries(after.supports)) if (sup[k] === v) sup[k] = before.supports[k as keyof SupportSettings]
    delete resin.boosts[b]
  } else {
    const after = boostChange(b, $state.snapshot(resin.settings), $state.snapshot(resin.supports))
    const before: BoostChange = { settings: {}, supports: {} }
    for (const k of Object.keys(after.settings)) (before.settings as Record<string, unknown>)[k] = s[k]
    for (const k of Object.keys(after.supports)) (before.supports as Record<string, unknown>)[k] = sup[k]
    Object.assign(resin.settings, after.settings)
    Object.assign(resin.supports, after.supports)
    resin.boosts[b] = { before, after }
  }
  localStorage.setItem('boaty.resinBoosts', JSON.stringify(resin.boosts))
  persist()
  clearResult()
}

// ---- Resin profiles: named exposure settings, like Chitubox's resin presets ----

function persistProfiles() {
  localStorage.setItem('boaty.resinProfiles', JSON.stringify(resin.profiles))
  localStorage.setItem('boaty.resinProfile', resin.profile)
}

export function saveProfile(name: string) {
  const n = name.trim().slice(0, 60)
  if (!n) return
  resin.profiles[n] = $state.snapshot(resin.settings)
  resin.profile = n
  persistProfiles()
}

export function applyProfile(name: string) {
  const p = resin.profiles[name]
  resin.profile = p ? name : ''
  persistProfiles()
  if (!p) return
  resin.settings = withResinDefaults(p)
  persist()
  clearResult()
}

export function deleteProfile(name: string) {
  delete resin.profiles[name]
  if (resin.profile === name) resin.profile = ''
  persistProfiles()
}

export function setSupport<K extends keyof SupportSettings>(key: K, value: SupportSettings[K]) {
  resin.supports[key] = value
  persist()
  clearResult()
}

// ---- Support profiles: every support and raft setting under a name ----

function persistSupportProfiles() {
  localStorage.setItem('boaty.resinSupportProfiles', JSON.stringify(resin.supportProfiles))
  localStorage.setItem('boaty.resinSupportProfile', resin.supportProfile)
}
export function saveSupportProfile(name: string) {
  const n = name.trim().slice(0, 60)
  if (!n) return
  resin.supportProfiles[n] = { ...$state.snapshot(resin.supports), extra: undefined, block: undefined }
  resin.supportProfile = n
  persistSupportProfiles()
}
export function applySupportProfile(name: string) {
  const p = resin.supportProfiles[name]
  resin.supportProfile = p ? name : ''
  persistSupportProfiles()
  if (!p) return
  resin.supports = { ...DEFAULT_SUPPORTS, ...$state.snapshot(p), enabled: true }
  persist()
  clearResult()
}
export function deleteSupportProfile(name: string) {
  delete resin.supportProfiles[name]
  if (resin.supportProfile === name) resin.supportProfile = ''
  persistSupportProfiles()
}
export function resetSupports() {
  resin.supports = { ...DEFAULT_SUPPORTS, enabled: resin.supports.enabled }
  persist()
  clearResult()
}

// ---- Drain holes at suction cups and sealed hollows ----

let vents: { modelId: string | null; list: Vent[] } | null = null
function dropVents() {
  vents = null
  resin.vents = 0
  resin.ventNote = null
}
export function clearVents() {
  dropVents()
  clearResult()
}

/** Works out a drain hole for every cup and sealed hollow of the last slice, and slices again with them. */
export async function drainCups() {
  const stl = exportActive('stl')
  if (!resin.result?.cups.length || !stl) return
  resin.venting = true
  resin.ventNote = null
  try {
    let missed = 0
    // Opening one pocket can leave another sealed further along (an arm that fills before it meets
    // the rest), so go again until none is left.
    for (let round = 0; round < 5 && resin.result?.cups.length; round++) {
      const r = resin.result
      const out = await runResin(
        {
          kind: 'vents',
          // Handed over for good, so each round gets its own.
          stl: stl.slice(0),
          printer: $state.snapshot(resinPrinter()),
          settings: $state.snapshot(resin.settings),
          softwareVersion: '',
          drain: { at: r.cups.map((c) => $state.snapshot(c.at) as [number, number, number]), r: Math.max(0.5, resin.hollow.diameter / 2), lift: r.support?.lift },
          ...engineJob(),
        },
        () => {},
      )
      // A hole drilled already that didn't help isn't worth drilling twice.
      const had = vents?.modelId === ws.activeId ? vents.list : []
      const fresh = out.filter((v): v is Vent => !!v && !had.some((h) => Math.hypot(h.b[0] - v.b[0], h.b[1] - v.b[1], h.b[2] - v.b[2]) < v.r))
      missed = out.length - fresh.length
      if (!fresh.length) break
      vents = { modelId: ws.activeId, list: [...had, ...fresh] }
      await sliceResinModel()
      if (resin.error) return
      resin.vents = vents.list.length
    }
    if (resin.result && !resin.result.cups.length) resin.ventNote = null
    else resin.ventNote = resin.vents ? `${missed || resin.result?.cups.length || 'Some'} still sealed: no wall there is thin enough to drill through.` : 'No wall thin enough to drill through. Tilt the model instead.'
  } catch (err) {
    if ((err as Error).message !== 'canceled') resin.ventNote = (err as Error).message
  } finally {
    resin.venting = false
  }
}

// ---- Auto-orient ----

export function setOrientGoal(goal: OrientGoal) {
  resin.orient.goal = goal
  localStorage.setItem('boaty.resinOrientGoal', goal)
}

/** The direction pointing down in the model's frame when the choices were worked out, as turned so far. */
let orientTurn = new THREE.Quaternion()

/** Works out the best ways up for the selected part and turns it to the best one. */
export async function orientForResin() {
  const positions = selectedTriangles()
  const id = selectedPartId()
  if (!positions?.length || !id) return
  const triangles = positions.length / 9
  const o = resin.orient
  o.busy = true
  o.error = null
  o.choices = []
  const started = performance.now()
  const engine = engines.id
  try {
    const p = resinPrinter()
    const out = await runResin(
      {
        kind: 'orient',
        ...engineJob(),
        stl: new Uint8Array(0),
        printer: $state.snapshot(p),
        settings: $state.snapshot(resin.settings),
        softwareVersion: '',
        orient: { positions, goal: o.goal, clean: o.clean, size: { x: p.sizeX, y: p.sizeY, z: p.sizeZ - Math.max(0, resin.supports.lift) } },
      },
      () => {},
    )
    // The model was switched while this ran: these choices aren't for it.
    if (selectedPartId() !== id) return
    noteTime({ what: 'orient', engine, model: activeModel()?.name ?? '', triangles: triangles, total: (performance.now() - started) / 1000 })
    o.partId = id
    o.now = out.now
    o.choices = out.ranked
    o.picked = -1
    orientTurn = new THREE.Quaternion()
    if (out.ranked.length) pickOrientation(0)
  } catch (err) {
    if ((err as Error).message !== 'canceled') o.error = (err as Error).message
  } finally {
    o.busy = false
  }
}

/** Turns the part to one of the ways up found (-1 = back to how it was). */
export function pickOrientation(i: number) {
  const o = resin.orient
  const c = i < 0 ? null : o.choices[i]
  if ((i >= 0 && !c) || i === o.picked) return
  if (selectedPartId() !== o.partId) {
    o.choices = []
    return
  }
  // Where the wanted "down" points now, after the turns made so far.
  const target = new THREE.Quaternion()
  if (c) {
    target.setFromUnitVectors(new THREE.Vector3(...c.down), new THREE.Vector3(0, 0, -1))
    if (c.turn) target.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2))
  }
  turning = true
  try {
    turnBy(target.clone().multiply(orientTurn.clone().invert()))
    orientTurn = target
    o.picked = i
  } finally {
    turning = false
  }
}

/** The support settings to use now, with everything placed by hand. */
function supportJob(): SupportSettings {
  const manual = manualPoints()
  // Island supports, plus supports placed by hand.
  const extra = [...(islandSupports && islandSupports.modelId === ws.activeId ? islandSupports.points : []), ...(manual.only ? [] : manual.supports.map((p) => ({ x: p.x, y: p.y, dz: 0, z: p.z, k: p.k })))]
  const on = resin.supports.enabled
  return {
    ...settingsSupports(),
    enabled: on || manual.supports.length > 0,
    // Not asked for automatic ones: only what was placed.
    autoIslands: on && resin.supports.autoIslands,
    extra: extra.length ? extra : undefined,
    fixed: manual.only ? manual.supports : on ? undefined : [],
    block: manual.blocks.length ? manual.blocks : undefined,
  }
}

/** Adds supports and shows them in 3D, without slicing. `keep`: only the ones placed by hand when automatic ones are off. */
export async function addSupports(keep = false) {
  const stl = exportActive('stl')
  if (!activeModel() || !stl) return
  if (!keep && !resin.supports.enabled) setSupport('enabled', true)
  const supports = supportJob()
  if (!supports.enabled) return dropSupports()
  const started = performance.now()
  clearResult()
  resin.error = null
  resin.building = true
  resin.progress = 0
  const modelId = ws.activeId
  try {
    // The worker takes the STL's memory; keep a copy for saving the model with its supports.
    const model = stl.slice()
    const key = supportsKey(supports)
    const place = placeNow()
    const engine = engines.id
    const out = await runResin({ kind: 'supports', stl, printer: $state.snapshot(resinPrinter()), settings: $state.snapshot(resin.settings), softwareVersion: '', supports, ...engineJob() }, (p) => (resin.progress = p))
    if (ws.activeId !== modelId) return
    base = { modelId, key, model, place, moved: false, engine, ready: engine !== 'original' ? out.ready : null }
    time('supports', engine, started, out.took, model)
    const g = out.support
    resin.built = { modelId, count: g.count, onModel: g.onModel, missed: g.missed, cut: g.cut, lift: g.lift, fixes: out.islandFixes, spots: g.spots, load: g.load, starter: g.starter, kept: g.kept, ledges: g.ledges, longRuns: g.longRuns, narrow: g.narrow }
    resin.outdated = false
    resin.showSupports = true
    supportPreview = { triangles: g.preview, lift: g.lift, model }
    recheckSupports()
    showSupports()
  } catch (err) {
    if ((err as Error).message !== 'canceled') resin.error = (err as Error).message
  } finally {
    resin.building = false
  }
}

/** No supports at all: automatic, under islands, or by hand. */
export function removeSupports() {
  clearPicks('support')
  pick.only = false
  islandSupports = null
  resin.islandSupports = 0
  setSupport('enabled', false)
  dropSupports()
}

/** One click: turn it the best way up, support it and clear islands. */
export async function autoPrepare() {
  if (!activeModel()) return
  try {
    resin.auto = 'Finding the best way up…'
    await orientForResin()
    if (resin.orient.error || !resin.orient.choices.length) return
    if (!resin.supports.autoIslands) setSupport('autoIslands', true)
    resin.auto = 'Adding supports…'
    await addSupports()
  } finally {
    resin.auto = null
  }
}

/** The hollowing settings as the slicer takes them. Holes placed by hand replace the automatic ones. */
export function hollowJob(): HollowSettings {
  const { enabled: _, wallTop, drain, ...rest } = $state.snapshot(resin.hollow) as HollowChoice
  return { ...rest, wallTop: wallTop || undefined, drain: drain && !holesNow().length }
}

export function setHollow<K extends keyof HollowChoice>(key: K, value: HollowChoice[K]) {
  resin.hollow[key] = value
  persist()
  clearResult()
}

/** Supports drawn in the 3D view (kept out of reactive state). */
interface SupportPreview { triangles: Float32Array; lift: number; model: Uint8Array }
let supportPreview: SupportPreview | null = null
function showSupports() {
  getViewer()?.setSupports(resin.showSupports && supportPreview ? supportPreview.triangles : null, supportPreview?.lift ?? 0)
}
/**
 * Saves the model with its supports and raft as one pre-supported STL, raised as it will print,
 * for any slicer to open. The model in the workspace is left as it was.
 */
export async function saveSupportedStl() {
  const sp = supportPreview
  const meta = activeModel()
  if (!sp || !meta) return
  resin.exportingStl = true
  resin.stlSaved = null
  resin.stlError = null
  try {
    await nextFrame()
    const data = supportedStl(sp.model, sp.triangles, sp.lift)
    const stem = meta.name.replace(/\.[^.]+$/, '')
    const res = await window.api.files.saveModel({ suggestedName: `${stem}-supported.stl`, format: 'stl', data })
    if (res.canceled) return
    if (!res.ok || !res.path) resin.stlError = res.error ?? 'Could not save the file.'
    else resin.stlSaved = { path: res.path, verified: !!res.verified }
  } catch (err) {
    resin.stlError = (err as Error).message
  } finally {
    resin.exportingStl = false
  }
}

/** One step: supports with the current settings (unless they are already on show), then save the STL. */
export async function presupportAndSave() {
  if (!activeModel()) return
  if (!supportPreview || resin.outdated) await addSupports()
  if (supportPreview) await saveSupportedStl()
}

export function toggleSupportView(on: boolean) {
  resin.showSupports = on
  showSupports()
}

export function resetSettings() {
  resin.settings = { ...DEFAULT_RESIN }
  persist()
  clearResult()
}

/** What the supports on show were made from: the settings, the model where it stood, and the finished work to slice with. */
interface Base { modelId: string | null; key: string; model: Uint8Array; place: THREE.Matrix4 | null; moved: boolean; engine: string; ready: ReadySupports | null }
let base: Base | null = null
/** Supports of the other open models, put back when their model is. */
const shelf = new Map<string, { built: BuiltSupports; preview: SupportPreview; base: Base }>()

/** Everything supports depend on besides the model itself. */
const supportsKey = (job: SupportSettings) => JSON.stringify([job, resin.settings.layerHeight])
/** Where the model stands, when it is a single part. */
function placeNow(): THREE.Matrix4 | null {
  const parts = activeParts()
  if (parts.length !== 1) return null
  parts[0]!.updateWorldMatrix(true, false)
  return parts[0]!.matrixWorld.clone()
}
/** Marks the supports on show as out of date when the model or a setting they depend on differs. */
function recheckSupports() {
  resin.outdated = !!resin.built && !!base && (base.moved || base.key !== supportsKey(supportJob()))
}

/** Takes the supports away. Only for "Remove all supports", or when there are none to make. */
function dropSupports() {
  clearResult()
  resin.built = null
  resin.outdated = false
  supportPreview = null
  base = null
  if (ws.activeId) shelf.delete(ws.activeId)
  getViewer()?.setSupports(null)
}

/** Another model comes to the front: this one's supports wait for it to come back. */
function switchModel() {
  clearResult()
  if (resin.built && supportPreview && base && resin.built.modelId) shelf.set(resin.built.modelId, { built: $state.snapshot(resin.built) as BuiltSupports, preview: supportPreview, base })
  resin.built = null
  resin.outdated = false
  supportPreview = null
  base = null
  islandSupports = null
  resin.islandSupports = 0
  dropVents()
  resin.orient.choices = []
  resin.orient.picked = -1
  getViewer()?.setSupports(null)
  queueMicrotask(() => {
    for (const id of shelf.keys()) if (!ws.models.some((m) => m.id === id)) shelf.delete(id)
    const back = ws.activeId ? shelf.get(ws.activeId) : undefined
    if (!back || resin.built) return
    resin.built = back.built
    supportPreview = back.preview
    base = back.base
    recheckSupports()
    showSupports()
  })
}

/** The model was edited: hand-placed points go with it, and supports too when it only slid along. */
function followModel() {
  if (!base || !resin.built || !supportPreview) return
  const now = placeNow()
  const was = base.place
  base.place = now
  if (!now || !was) {
    base.moved = true
    return
  }
  const by = now.clone().multiply(was.clone().invert())
  const e = by.elements
  const turned = [0, 5, 10].some((i) => Math.abs(e[i]! - 1) > 1e-6) || [1, 2, 4, 6, 8, 9].some((i) => Math.abs(e[i]!) > 1e-6)
  const [dx, dy, dz] = [e[12]!, e[13]!, e[14]!]
  if (turned || dx || dy || dz) movePicks(by)
  if (turned || islandSupports) {
    islandSupports = null
    resin.islandSupports = 0
    base.moved = true
    return
  }
  // Slid along, or not moved at all: a changed shape under the same place is caught by comparing below.
  const model = exportActive('stl')
  if (!model) return
  if (!dx && !dy && !dz) {
    if (!sameBytes(model, base.model)) base.moved = true
    return
  }
  const slide = (a: Float32Array, step: number, z: number) => {
    const out = a.slice()
    for (let i = 0; i < out.length; i += step) {
      out[i] = out[i]! + dx
      out[i + 1] = out[i + 1]! + dy
      if (step > 2) out[i + 2] = out[i + 2]! + z
    }
    return out
  }
  // In 3D they are drawn raised off the plate, so only sliding across it moves them there.
  const triangles = slide(supportPreview.triangles, 3, 0)
  const spots = slide($state.snapshot(resin.built.spots) as Float32Array, 4, dz)
  supportPreview = { triangles, lift: supportPreview.lift, model }
  resin.built = { ...resin.built, spots }
  base = { ...base, model, key: supportsKey(supportJob()), ready: null }
}

function sameBytes(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false
  // The first 80 bytes are a title; the rest is the triangles.
  for (let i = 80; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/** Notes how long a run took. */
function time(what: 'supports' | 'slice', engine: string, started: number, took: Took, model: Uint8Array) {
  noteTime({ what, engine, model: activeModel()?.name ?? '', triangles: Math.max(0, Math.floor((model.length - 84) / 50)), total: (performance.now() - started) / 1000, took })
}

/** Drops the sliced file after a change. Supports stay on show until they are removed. */
export function clearResult() {
  recheckSupports()
  parts = null
  resin.stlSaved = null
  resin.stlError = null
  getViewer()?.setPrintedTo(null)
  slicedAt = null
  resin.island = -1
  getViewer()?.setIslands(null, null)
  resin.result = null
  resin.thumb = null
  resin.savedPath = null
  resin.saveError = null
  resin.layerUrl = null
  resin.layerZoom = 1
  resin.layerBig = false
  resin.layerEdits = 0
  layerUndo = []
  centre = null
  layerView = null
}

/** The print, with its supports, as the small and large pictures printers show on their screen. */
function previews(supports: Float32Array | null, lift: number): { small?: Uint8ClampedArray; big?: Uint8ClampedArray } {
  const pic = getViewer()?.portrait(supports, BIG_PREVIEW * 2, lift)
  if (!pic) return {}
  resin.thumb = pic.toDataURL('image/webp', 0.85)
  const draw = (size: number) => {
    const c = document.createElement('canvas')
    c.width = c.height = size
    const g = c.getContext('2d')
    if (!g) return undefined
    g.imageSmoothingQuality = 'high'
    g.drawImage(pic, 0, 0, size, size)
    return g.getImageData(0, 0, size, size).data
  }
  return { small: draw(SMALL_PREVIEW), big: draw(BIG_PREVIEW) }
}

const settingsSupports = () => $state.snapshot(resin.supports)

export async function sliceResinModel() {
  const model = activeModel()
  const stl = exportActive('stl')
  if (!model || !stl) return
  hideHollow()
  const started = performance.now()
  const engine = engines.id
  clearResult()
  resin.error = null
  resin.slicing = true
  resin.progress = 0
  const printer = $state.snapshot(resinPrinter())
  const settings = $state.snapshot(resin.settings)
  const at = getViewer()?.modelMatrix() ?? null
  const placed = stl.slice()
  const supports = supportJob()
  const key = supportsKey(supports)
  const place = placeNow()
  const venting = (!!vents && vents.modelId === ws.activeId && vents.list.length > 0) || (resin.hollow.enabled && holesNow().length > 0)
  // The supports on show, when they are for exactly this model and these settings.
  const ready = engine !== 'original' && base?.engine === engine && resin.built && !resin.outdated && !venting && base?.ready && base.key === key && base.modelId === ws.activeId && sameBytes(placed, base.model) ? base.ready : undefined
  try {
    const out = await runResin(
      {
        stl,
        printer,
        settings,
        softwareVersion: updates.state?.current ?? 'dev',
        supports,
        ...engineJob(),
        ready,
        vents: [...(vents && vents.modelId === ws.activeId ? vents.list : []), ...(resin.hollow.enabled ? holesNow() : [])],
        hollow: resin.hollow.enabled ? hollowJob() : undefined,
      },
      (p) => (resin.progress = p),
    )
    parts = out.parts
    // The picture is taken now that the supports are known.
    lastPreviews = previews(out.support?.preview ?? null, out.support?.lift ?? 0)
    setGooPreviews(parts[0]!, lastPreviews.small, lastPreviews.big)
    resin.result = {
      layers: out.layers,
      printSeconds: out.printSeconds,
      volumeMm3: out.volumeMm3,
      weightG: out.weightG,
      bytes: out.bytes,
      size: out.size,
      printer,
      modelId: ws.activeId,
      name: model.name.replace(/\.[^.]+$/, ''),
      islands: out.islands,
      islandCount: out.islandCount,
      support: out.support ? { count: out.support.count, onModel: out.support.onModel, missed: out.support.missed, cut: out.support.cut, lift: out.support.lift, fixes: out.islandFixes ?? 0, spots: out.support.spots, tip: resin.supports.tip, load: out.support.load, starter: out.support.starter, kept: out.support.kept, ledges: out.support.ledges, longRuns: out.support.longRuns, narrow: out.support.narrow } : undefined,
      origin: out.origin,
      mirror: settings.mirror,
      layerHeight: settings.layerHeight,
      bottomLayers: settings.bottomLayers,
      cups: out.cups,
      areas: out.areas,
      hollow: out.hollow ? { ...out.hollow, drain: resin.hollow.drain } : undefined,
    }
    const g = out.support
    resin.built = g ? { modelId: ws.activeId, count: g.count, onModel: g.onModel, missed: g.missed, cut: g.cut, lift: g.lift, fixes: out.islandFixes ?? 0, spots: g.spots, load: g.load, starter: g.starter, kept: g.kept, ledges: g.ledges, longRuns: g.longRuns, narrow: g.narrow } : null
    // Drain holes push supports aside, so those are not the ones to start the next slice from.
    base = g ? { modelId: ws.activeId, key, model: placed, place, moved: false, engine, ready: engine !== 'original' && !venting && !resin.hollow.enabled ? (out.ready ?? null) : (ready ?? null) } : null
    recheckSupports()
    recheck()
    supportPreview = g ? { triangles: g.preview, lift: g.lift, model: placed } : null
    showSupports()
    time('slice', engine, started, out.took, placed)
    slicedAt = at
    showIslands()
    showLayer(out.islands[0]?.layer ?? Math.floor(out.layers / 3))
  } catch (err) {
    const msg = (err as Error).message
    if (msg !== 'canceled') resin.error = msg
  } finally {
    resin.slicing = false
  }
}

/** Builds the exposure test print for the chosen printer around the current exposure. */
export async function makeExposureTest() {
  clearResult()
  resin.error = null
  resin.slicing = true
  resin.progress = 0
  const printer = $state.snapshot(resinPrinter())
  const settings = $state.snapshot(resin.settings)
  try {
    const out = (await runResin(
      { kind: 'test', stl: new Uint8Array(0), printer, settings, softwareVersion: updates.state?.current ?? 'dev' },
      (p) => (resin.progress = p),
    )) as Awaited<ReturnType<typeof runResin>> & { times?: number[] }
    parts = out.parts
    lastPreviews = {}
    resin.result = {
      layers: out.layers,
      printSeconds: out.printSeconds,
      volumeMm3: out.volumeMm3,
      weightG: out.weightG,
      bytes: out.bytes,
      size: out.size,
      printer,
      modelId: ws.activeId,
      name: `exposure-test-${settings.exposure}s`,
      islands: [],
      islandCount: 0,
      origin: out.origin,
      mirror: settings.mirror,
      layerHeight: settings.layerHeight,
      bottomLayers: settings.bottomLayers,
      cups: [],
      areas: [],
      test: out.times,
    }
    showLayer(Math.round(out.layers * 0.6))
  } catch (err) {
    const msg = (err as Error).message
    if (msg !== 'canceled') resin.error = msg
  } finally {
    resin.slicing = false
  }
}

export function cancelResinSlice() {
  cancelResin()
}

export async function saveResin() {
  const r = resin.result
  if (!parts || !r) return
  resin.saving = true
  resin.saved = null
  resin.saveError = null
  const stop = window.api.resin.onSaveProgress((done) => (resin.saved = done))
  try {
    await nextFrame()
    const file = printFile(r, parts)
    const res = await window.api.resin.save({ suggestedName: file.name, parts: file.parts })
    if (res.ok && res.path) {
      resin.savedPath = res.path
      const s = resin.settings
      void recordPrint({
        name: r.test ? `Exposure test (${r.test.join(' / ')} s)` : (activeModel()?.name ?? `${r.name}.stl`),
        kind: 'resin',
        how: 'saved',
        printer: r.printer.name,
        path: res.path,
        seconds: r.printSeconds,
        grams: r.weightG,
        ml: r.volumeMm3 / 1000,
        cost: printCost('resin', r.volumeMm3 / 1000, r.printSeconds)?.total ?? null,
        settings: `${s.layerHeight} mm layers · ${s.exposure} s / ${s.bottomExposure} s × ${s.bottomLayers}`,
      })
    }
    else if (!res.canceled) resin.saveError = res.error ?? 'Could not save the file.'
  } catch (err) {
    resin.saveError = (err as Error).message
  } finally {
    stop()
    resin.saving = false
  }
}

function showIslands() {
  const r = resin.result
  const px = r ? r.printer.sizeX / r.printer.resX : 0
  getViewer()?.setIslands(
    r?.islands.map((i) => ({ x: i.x, y: i.y, z: i.z, r: Math.max(i.radiusPx * px, 0.5) })) ?? null,
    slicedAt,
    resin.island,
  )
}

/** Picks an island from the list: its layer in the preview, and the 3D view zoomed to it. Again to let go. */
export function pickIsland(i: number) {
  const r = resin.result
  if (!r) return
  resin.island = resin.island === i ? -1 : i
  showIslands()
  const isl = r.islands[resin.island]
  if (isl) showLayer(isl.layer)
  else showLayer(resin.layer)
}

/** Works out the printability score of the result as it is now. */
function recheck() {
  const r = resin.result
  if (!r) return
  r.check = printability(r as Parameters<typeof printability>[0], {
    plateArea: r.printer.sizeX * r.printer.sizeY,
    bottomLayers: r.bottomLayers,
    layerHeight: r.layerHeight,
    height: r.size.z,
    supports: r.support ? { count: r.support.count, missed: r.support.missed, load: r.support.load, narrow: r.support.narrow } : undefined,
  })
}

// ---- Layer preview: view and edits ----

/** The picture on screen: its top left corner and pixels per picture pixel. */
let layerView: { c0: number; r0: number; scale: number; w: number; h: number } | null = null
/** Middle of the view (layer pixels); null = the middle of the print. */
let centre: { c: number; r: number } | null = null
export const layerAt = () => layerView
export const pixelMm = () => (resin.result ? resin.result.printer.sizeX / resin.result.printer.resX : 0.02)
/** Mirrored layer images are shown the right way round, as the model looks from above. */
const across = (x: number) => (resin.result?.mirror ? 1 - x : x)
/** Picture position (0–1) to layer pixels. */
const toPixel = (x: number, y: number) => ({ col: layerView!.c0 + across(x) * layerView!.w * layerView!.scale, row: layerView!.r0 + y * layerView!.h * layerView!.scale })

export function resetView() {
  resin.layerZoom = 1
  centre = null
  showLayer(resin.layer)
}
export function zoomLayer(by: number, x: number, y: number) {
  if (!layerView) return
  const z = Math.max(1, Math.min(60, resin.layerZoom * by))
  const at = toPixel(x, y)
  const k = resin.layerZoom / z
  // The spot under the pointer stays put.
  const mid = { c: layerView.c0 + (layerView.w * layerView.scale) / 2, r: layerView.r0 + (layerView.h * layerView.scale) / 2 }
  centre = z === 1 ? null : { c: at.col + (mid.c - at.col) * k, r: at.row + (mid.r - at.row) * k }
  resin.layerZoom = z
  showLayer(resin.layer)
}
export function panLayer(dx: number, dy: number) {
  if (!layerView || resin.layerZoom === 1) return
  centre = { c: layerView.c0 + across(0.5 + dx) * layerView.w * layerView.scale, r: layerView.r0 + (0.5 + dy) * layerView.h * layerView.scale }
  showLayer(resin.layer)
}

/** Records replaced by each edit, for Undo. */
let layerUndo: Map<number, Uint8Array>[] = []

function geometry(r: ResinResult): LayerGeometry {
  const { resX, resY, sizeX, sizeY } = r.printer
  const w = sizeX / resX
  const h = sizeY / resY
  const o = r.origin
  return {
    resX,
    resY,
    pxArea: w * h,
    layerHeight: r.layerHeight,
    toX: r.mirror ? (c) => (resX - c) * w + o.cx - sizeX / 2 : (c) => c * w + o.cx - sizeX / 2,
    toY: (row) => o.cy + sizeY / 2 - row * h,
    minZ: o.minZ,
  }
}

/** Puts changed layers in place and works out what that changes: islands, volume, score. */
function putLayers(changed: Map<number, Uint8Array>) {
  const r = resin.result
  if (!parts || !r) return
  const g = geometry(r)
  const look = new Set<number>()
  for (const [l, rec] of changed) {
    r.bytes += rec.length - parts[l + 1]!.length
    parts[l + 1] = rec
    r.areas[l] = litPixels(rec) * g.pxArea
    look.add(l)
    if (l + 1 < r.layers) look.add(l + 1)
  }
  const kept = r.islands.filter((i) => !look.has(i.layer))
  const dropped = r.islands.length - kept.length
  const fresh: ResinIsland[] = []
  for (const l of look) if (l > 0) fresh.push(...islandsOn(parts[l + 1]!, parts[l]!, l, g))
  r.islands = [...kept, ...fresh].sort((a, b) => a.layer - b.layer)
  r.islandCount += fresh.length - dropped
  r.volumeMm3 = r.areas.reduce((a, x) => a + x, 0) * r.layerHeight
  r.weightG = (r.volumeMm3 / 1000) * resin.settings.density
  resin.island = -1
  resin.savedPath = null
  recheck()
  showIslands()
  showLayer(resin.layer)
}
function editLayers(changed: Map<number, Uint8Array>) {
  const before = new Map<number, Uint8Array>()
  for (const l of changed.keys()) before.set(l, parts![l + 1]!)
  layerUndo.push(before)
  if (layerUndo.length > 40) layerUndo.shift()
  resin.layerEdits = layerUndo.length
  putLayers(changed)
}
export function undoLayerEdit() {
  const was = layerUndo.pop()
  resin.layerEdits = layerUndo.length
  if (was) putLayers(was)
}

/** Draws or erases along a path in the picture, `width` mm wide, on this layer and the next ones up. */
export function dabLayers(path: { x: number; y: number }[], width: number, on: boolean, reach: number) {
  const r = resin.result
  if (!parts || !r || !layerView || !path.length) return
  const rad = Math.max(0.5, Math.min(2000, width / 2 / pixelMm()))
  const dabs: Dab[] = []
  let prev: { col: number; row: number } | null = null
  for (const p of path) {
    const q = toPixel(p.x, p.y)
    const n = prev ? Math.max(1, Math.ceil(Math.hypot(q.col - prev.col, q.row - prev.row) / Math.max(0.5, rad / 2))) : 1
    for (let i = 1; i <= n; i++) {
      const k = i / n
      dabs.push({ col: prev ? prev.col + (q.col - prev.col) * k : q.col, row: prev ? prev.row + (q.row - prev.row) * k : q.row, r: rad })
    }
    prev = q
  }
  const changed = new Map<number, Uint8Array>()
  for (let l = resin.layer; l < Math.min(r.layers, resin.layer + Math.max(1, Math.round(reach))); l++) changed.set(l, dabLayer(parts[l + 1]!, r.printer.resX, r.printer.resY, dabs, on))
  editLayers(changed)
}

/** Takes out the patch under a spot in the picture; returns how many layers it reached. */
export function clickIsland(x: number, y: number) {
  if (!layerView) return 0
  const p = toPixel(x, y)
  return takeOut(resin.layer, p.col, p.row)
}
/** Takes out an island from the list. */
export function deleteIsland(i: number) {
  const isl = resin.result?.islands[i]
  return isl ? takeOut(isl.layer, isl.col, isl.row) : 0
}
function takeOut(l: number, col: number, row: number) {
  const r = resin.result
  if (!parts || !r) return 0
  const list = parts
  const changed = removeIsland((n) => list[n + 1], r.layers, l, col, row, r.printer.resX, r.printer.resY)
  if (!changed) return 0
  resin.layer = l
  editLayers(changed)
  return changed.size
}

/** Draws layer `n` of the sliced file, scaled down, in the neon colour. */
export function showLayer(n: number) {
  const r = resin.result
  if (!parts || !r) return
  n = Math.max(0, Math.min(r.layers - 1, Math.round(n)))
  resin.layer = n
  // The 3D view printed as far as this layer, to see both together.
  if (resin.cut3d) getViewer()?.setPrintedTo((n + 1) * r.layerHeight)
  const rec = parts[n + 1]
  if (!rec) return
  const image = layerImage(rec)
  const { resX, resY, sizeX, sizeY } = r.printer
  // Show the part of the plate the print is on (it is centred), with a margin, not the whole screen.
  const margin = 6
  const wide = Math.min(resX, Math.ceil(((r.size.x + margin * 2) / sizeX) * resX))
  const tall = Math.min(resY, Math.ceil(((r.size.y + margin * 2) / sizeY) * resY))
  const zoom = resin.layerZoom
  const cropW = Math.max(8, Math.ceil(wide / zoom))
  const cropH = Math.max(8, Math.ceil(tall / zoom))
  const c0 = Math.max(0, Math.min(resX - cropW, Math.floor((centre?.c ?? resX / 2) - cropW / 2)))
  const r0 = Math.max(0, Math.min(resY - cropH, Math.floor((centre?.r ?? resY / 2) - cropH / 2)))
  const scale = Math.max(cropW / (resin.layerBig ? 1600 : 720), cropH / (resin.layerBig ? 1000 : 400), 1)
  const w = Math.max(1, Math.ceil(cropW / scale))
  const h = Math.max(1, Math.ceil(cropH / scale))
  layerView = { c0, r0, scale, w, h }
  const cells = new Uint8Array(w * h)
  let pos = 0
  decodeLayer(image, (length, value) => {
    if (value) {
      let p = pos
      let left = length
      while (left > 0) {
        const row = Math.floor(p / resX)
        const col = p % resX
        const n2 = Math.min(left, resX - col)
        const cy = Math.floor((row - r0) / scale)
        if (cy >= 0 && cy < h) {
          const base = cy * w
          const from = Math.max(0, Math.floor((col - c0) / scale))
          const end = Math.min(w - 1, Math.floor((col + n2 - 1 - c0) / scale))
          for (let c = from; c <= end; c++) if (cells[base + c]! < value) cells[base + c] = value
        }
        p += n2
        left -= n2
      }
    }
    pos += length
  })
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const g = canvas.getContext('2d')
  if (!g) return
  const img = g.createImageData(w, h)
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#f5c400'
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(accent)
  const [ar, ag, ab] = m ? [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)] : [245, 196, 0]
  for (let i = 0; i < cells.length; i++) {
    const v = cells[i]! / 255
    img.data[i * 4] = 12 + (ar - 12) * v
    img.data[i * 4 + 1] = 13 + (ag - 13) * v
    img.data[i * 4 + 2] = 16 + (ab - 16) * v
    img.data[i * 4 + 3] = 255
  }
  g.putImageData(img, 0, 0)
  if (r.mirror) {
    g.setTransform(-1, 0, 0, 1, w, 0)
    g.drawImage(canvas, 0, 0)
  }
  // Ring the islands that start on this layer.
  g.lineWidth = 2
  r.islands.forEach((isl, i) => {
    if (isl.layer !== n) return
    const picked = i === resin.island
    g.strokeStyle = picked ? '#ff3df2' : 'rgba(255, 61, 242, 0.75)'
    g.lineWidth = picked ? 3 : 2
    g.beginPath()
    g.arc((isl.col - c0) / scale, (isl.row - r0) / scale, Math.max(6, isl.radiusPx / scale + 5), 0, Math.PI * 2)
    g.stroke()
  })
  resin.layerUrl = canvas.toDataURL('image/png')
}

/** Something is running, so the engine can't be changed now. */
export const engineBusy = () => resin.building || resin.slicing || resin.orient.busy || !!resin.auto || ws.repairing
