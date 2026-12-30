import { isFdmKind } from '../../types/slicing'
import { tick } from 'svelte'
import type {
  FilamentSlot,
  LayerAction,
  MulticolorSettings,
  PrinterFilament,
  SlotMatch,
  EngineState,
  ImportCandidate,
  ImportSource,
  PresetCatalog,
  PresetRef,
  PrinterInfo,
  SendResult,
  SerialPortChoice,
  SliceOverrides,
  SliceResult,
  SliceSettings,
  SliceSummary,
} from '../../types/slicing'
import type { GcodePreview } from '../../engine/gcode/parseGcode'
import { fitsMachine, madeFor, saneOverrides } from '../../../electron/slicing/presets'
import { withQuality, type QualityContext, type QualityId } from '../../../electron/slicing/quality'
import { withAdhesion, type AdhesionContext, type AdhesionId } from '../../../electron/slicing/adhesion'
import { parseGcodeInWorker } from '../../engine/gcode/runParse'
import { baseMaterial, cleanMulticolor, colorDistance, colorSetup, matchSlots, MAX_SLOTS, SLOT_COLORS, slotsOf } from '../../../electron/slicing/multicolor'
import { printCost } from '../../app/costs.svelte'
import { recordPrint } from '../history/history.svelte'
import { useFilament } from '../workshop/workshop.svelte'
import { activeModel, exportActive, getViewer, onModelChange, plateForSlicing, setBed, onFilaments, setFilamentColors, ws } from '../workspace/store.svelte'
import { startUsbPrint } from './usb.svelte'
import { resin } from './resin.svelte'

const SETTINGS_KEY = 'boaty.slice'

/** Saved or opened settings, with anything unusable dropped. */
export function saneSettings(s: SliceSettings): SliceSettings {
  const out: SliceSettings = { machine: s.machine, process: s.process ?? '', filament: s.filament ?? '', overrides: saneOverrides({ ...(s.overrides ?? {}) }) }
  if (Array.isArray(s.slots) && s.slots.length) out.slots = slotsOf(out.filament ? { filament: out.filament, slots: s.slots } : { filament: '', slots: s.slots })
  const mc = cleanMulticolor(s.multicolor)
  if (Object.keys(mc).length) out.multicolor = mc
  return out
}

function loadSettings(): SliceSettings {
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '') as SliceSettings
    if (s && typeof s.machine === 'string') return saneSettings(s)
  } catch {
    /* defaults */
  }
  return { machine: '', process: '', filament: '', overrides: {} }
}

export interface FeatureStat {
  name: string
  color: string
  count: number
}

export const sl = $state({
  engine: null as EngineState | null,
  catalog: null as PresetCatalog | null,
  catalogLoading: false,
  catalogError: null as string | null,
  settings: loadSettings(),
  showAll: false,
  slicing: false,
  sliceStarted: 0,
  result: null as SliceResult | null,
  resultFor: null as string | null,
  stale: false,
  error: null as string | null,
  /** Where G-code is saved (the user's pick, often a USB stick). */
  gcodeFolder: null as string | null,
  candidates: [] as ImportCandidate[],
  importing: null as ImportSource | null,
  importNotes: [] as string[],
  printers: [] as PrinterInfo[],
  printerId: localStorage.getItem('boaty.printer') ?? '',
  startPrint: true,
  sending: false,
  sendResult: null as SendResult | null,
  managePrinters: false,
  /** What the chosen printer's own profile starts with. */
  defaults: { machine: '', process: null as string | null, filament: null as string | null },
  /** The chosen printer's filament slots, and which one feeds each colour of the slice. */
  slotMap: { printer: '', slots: [] as PrinterFilament[], match: [] as SlotMatch[], note: '' },
  /** The custom printer editor: open for a new printer, or for editing one by name. */
  editor: null as null | { edit: string | null },
  /** The window listing every engine setting for the chosen presets. */
  allSettings: false,
  /** Colour changes, pauses and other actions at chosen heights, per model. */
  layerActions: {} as Record<string, LayerAction[]>,
  /** The result is a G-code file opened from disk, not a slice of the plate. */
  external: false,
  /** The settings the current result was sliced with (for comparing with the next slice). */
  resultSettings: null as SliceSettings | null,
  /** The slice before the current one, kept so the two can be compared. */
  previous: null as null | { name: string; summary: SliceSummary; settings: SliceSettings | null },
  /** Things to know about the last slice (modifier parts that touched no model, actions that didn't land). */
  sliceNotes: [] as string[],
  /** Set while the system is waiting for the user to pick a USB serial port. */
  portChoices: null as SerialPortChoice[] | null,
  preview: {
    loading: false,
    ready: false,
    on: false,
    layers: 0,
    layer: 0,
    layerZ: [] as number[],
    features: [] as FeatureStat[],
    travel: false,
    /** What the toolpaths are coloured by. */
    colorMode: (['feature', 'filament', 'speed', 'flow', 'layerTime', 'fan', 'temp'].includes(localStorage.getItem('boaty.colorMode') ?? '') ? localStorage.getItem('boaty.colorMode') : 'feature') as ColorMode,
    /** The value range the gradient spans, for the legend (null in feature mode). */
    scale: null as null | { min: number; max: number; unit: string },
    /** Playback of the path, move by move. */
    playing: false,
    /** Share of the path printed so far in playback, 0–1 (1 = all shown). */
    done: 1,
    /** Index into PLAY_SPEEDS. */
    speed: Number(localStorage.getItem('boaty.playSpeed') ?? 2) || 0,
  },
})

/** Toolpath colours by feature. Bright enough to read on the dark plate. */
const FEATURE_COLORS: Record<string, string> = {
  'Outer wall': '#ff9f1c',
  'Inner wall': '#ffe066',
  'Sparse infill': '#e0457b',
  'Solid infill': '#a64dff',
  'Top surface': '#ff4d5e',
  'Bottom surface': '#4d7cff',
  Bridge: '#3ddcff',
  Support: '#3ee08f',
  // Brims and ears stand out, so you can see they're there before printing.
  Brim: '#b6f23a',
  Skirt: '#d4dae3',
  'Skirt / brim': '#b6f23a',
  'Gap infill': '#f5f5f5',
  Ironing: '#ff8ad8',
  'Prime tower': '#7fd1b9',
}
export const featureColor = (name: string) => FEATURE_COLORS[name] ?? '#6b7280'

export type ColorMode = 'feature' | 'filament' | 'speed' | 'flow' | 'layerTime' | 'fan' | 'temp'
export const COLOR_MODES: { id: ColorMode; label: string; unit: string; hint: string }[] = [
  { id: 'feature', label: 'Line type', unit: '', hint: 'Walls, infill, supports and the rest' },
  { id: 'filament', label: 'Filament', unit: '', hint: 'Which filament prints each line, in its own colour' },
  { id: 'speed', label: 'Speed', unit: 'mm/s', hint: 'How fast the nozzle moves while printing' },
  { id: 'flow', label: 'Flow', unit: 'mm³/s', hint: 'Plastic pushed per second. Near your hotend’s limit, prints under-extrude' },
  { id: 'layerTime', label: 'Layer time', unit: 's', hint: 'Time per layer. Very short layers can’t cool and may sag' },
  { id: 'fan', label: 'Fan', unit: '%', hint: 'Part-cooling fan speed' },
  { id: 'temp', label: 'Temperature', unit: '°C', hint: 'Nozzle temperature' },
]

/** The parsed toolpaths on show, for recolouring. */
let shown: GcodePreview | null = null

/** Blue → cyan → green → yellow → red. */
const RAMP = [
  [0.17, 0.24, 1],
  [0, 0.83, 1],
  [0.24, 0.88, 0.56],
  [1, 0.88, 0.4],
  [1, 0.3, 0.37],
]
export const RAMP_CSS = `linear-gradient(90deg, ${RAMP.map((c) => `rgb(${c.map((v) => Math.round(v * 255)).join(',')})`).join(', ')})`

function ramp(t: number, out: Float32Array, o: number) {
  const x = Math.max(0, Math.min(1, t)) * (RAMP.length - 1)
  const i = Math.min(RAMP.length - 2, Math.floor(x))
  const f = x - i
  const a = RAMP[i]!
  const b = RAMP[i + 1]!
  out[o] = a[0]! + (b[0]! - a[0]!) * f
  out[o + 1] = a[1]! + (b[1]! - a[1]!) * f
  out[o + 2] = a[2]! + (b[2]! - a[2]!) * f
}

/** Per-segment values for a colour mode. */
export function modeValues(p: GcodePreview, mode: Exclude<ColorMode, 'feature' | 'filament'>): ArrayLike<number> {
  if (mode === 'speed') return p.speedOf
  if (mode === 'flow') return p.flowOf
  if (mode === 'fan') return p.fanOf
  if (mode === 'temp') return p.tempOf
  const v = new Float32Array(p.featureOf.length)
  let start = 0
  for (let l = 0; l < p.layerEnds.length; l++) {
    const end = p.layerEnds[l]!
    v.fill(p.layerTime[l] ?? 0, start, end)
    start = end
  }
  return v
}

/** The range to colour across: the 1st–99th percentile, so one odd move doesn't flatten the rest. */
export function valueRange(v: ArrayLike<number>, mode: ColorMode): { min: number; max: number } {
  if (mode === 'fan') return { min: 0, max: 100 }
  const n = v.length
  if (!n) return { min: 0, max: 1 }
  const step = Math.max(1, Math.floor(n / 20000))
  const sample: number[] = []
  for (let i = 0; i < n; i += step) sample.push(v[i]!)
  sample.sort((a, b) => a - b)
  let min = sample[Math.floor(sample.length * 0.01)]!
  let max = sample[Math.min(sample.length - 1, Math.floor(sample.length * 0.99))]!
  if (max - min < 1e-6) {
    min = Math.max(0, min - 1)
    max = max + 1
  }
  return { min, max }
}

/** Colours the toolpaths by line type, speed, flow, layer time, fan or temperature. */
export function setColorMode(mode: ColorMode) {
  sl.preview.colorMode = mode
  localStorage.setItem('boaty.colorMode', mode)
  applyColorMode()
}

function applyColorMode() {
  const v = getViewer()
  const p = shown
  const mode = sl.preview.colorMode
  if (!v || !p) return
  if (mode === 'feature') {
    sl.preview.scale = null
    v.setPreviewColors(null)
    return
  }
  if (mode === 'filament') {
    sl.preview.scale = null
    const used = sl.result?.summary?.filaments ?? colorsOf()
    const rgb = Array.from({ length: MAX_SLOTS }, (_, i) => {
      const c = used[i]?.color ?? SLOT_COLORS[i]!
      // Black would vanish on the dark plate.
      return [1, 3, 5].map((k) => Math.max(0.03, (parseInt(c.slice(k, k + 2), 16) / 255) ** 2.2))
    })
    const col = new Float32Array(p.featureOf.length * 3)
    for (let i = 0; i < p.toolOf.length; i++) col.set(rgb[p.toolOf[i]!] ?? rgb[0]!, i * 3)
    v.setPreviewColors(col)
    return
  }
  const vals = modeValues(p, mode)
  const { min, max } = valueRange(vals, mode)
  const out = new Float32Array(p.featureOf.length * 3)
  const span = max - min
  for (let i = 0; i < p.featureOf.length; i++) ramp((vals[i]! - min) / span, out, i * 3)
  v.setPreviewColors(out)
  sl.preview.scale = { min, max, unit: COLOR_MODES.find((m) => m.id === mode)!.unit }
}

function persist() {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify($state.snapshot(sl.settings)))
}

let started = false
/** Loads engine state, printers and import sources once. */
export function initSlicing() {
  if (started) return
  started = true
  const off = window.api.engine.onState((s) => {
    const wasInstalling = sl.engine?.installing
    sl.engine = s
    if (wasInstalling && !s.installing && s.source) void loadCatalog()
  })
  void window.api.engine.get().then((s) => {
    sl.engine = s
    if (s.source) void loadCatalog()
  })
  void window.api.printers.list().then((p) => (sl.printers = p))
  void window.api.engine.importCandidates().then((c) => (sl.candidates = c))
  const offPorts = window.api.printers.onChoosePort((ports) => {
    sl.portChoices = ports
    ws.layout = ws.layout === 'browse' ? 'split' : ws.layout
    ws.sidebarOpen = true
    ws.sidebarTab = 'slice'
  })
  onModelChange((change) => {
    if (change === 'switch') clearSlice()
    else if (sl.result?.ok) sl.stale = true
  })
  return () => {
    off()
    offPorts()
  }
}

export function answerPort(portId: string | null) {
  window.api.printers.choosePort(portId)
  sl.portChoices = null
}

export async function loadCatalog(refresh = false) {
  sl.catalogLoading = true
  sl.catalogError = null
  try {
    sl.catalog = await window.api.engine.catalog(refresh)
    ensureValidSelection()
    void followDefaults()
    void followBed()
  } catch (err) {
    sl.catalogError = cleanError(err)
  } finally {
    sl.catalogLoading = false
  }
}

const cleanError = (err: unknown) => String((err as Error).message ?? err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

export const machineRef = (): PresetRef | undefined => sl.catalog?.machines.find((m) => m.name === sl.settings.machine)

/** Whether a preset is meant for the chosen printer. */
export const madeForThis = (p: PresetRef) => madeFor(p, machineRef(), sl.defaults.machine === sl.settings.machine ? sl.defaults[p.kind === 'process' ? 'process' : 'filament'] : null)

/** Set while the process or filament was picked by Boaty rather than by the person, so the printer's own default may replace it. */
let guessed = { process: false, filament: false }

/** Asks the engine what the printer starts with, and uses it where Boaty only guessed. */
async function followDefaults() {
  const machine = sl.settings.machine
  if (!machine || sl.defaults.machine === machine) return
  try {
    const d = await window.api.engine.machineDefaults(machine)
    if (sl.settings.machine !== machine) return
    sl.defaults = { machine, ...d }
    const mine = (n: string) => n.endsWith(`@${machine}`) && !!sl.catalog?.processes.concat(sl.catalog.filaments).some((p) => p.name === n && p.user)
    if (guessed.process && d.process && !mine(sl.settings.process)) sl.settings.process = d.process
    if (guessed.filament && d.filament && !mine(sl.settings.filament)) setPreset('filament', d.filament)
    guessed = { process: false, filament: false }
    persist()
  } catch (err) {
    console.warn(`defaults for ${machine}: ${cleanError(err)}`)
  }
}

/** Keeps the chosen process and filament valid for the chosen printer. */
function ensureValidSelection() {
  const c = sl.catalog
  if (!c) return
  const m = machineRef()
  if (!m) {
    sl.settings.machine = ''
    return
  }
  const fitting = (list: PresetRef[]) => list.filter((p) => fitsMachine(p, m))
  // Presets made for exactly this printer (a custom printer's own, or the ones Boaty ships) come first.
  const mine = (p: PresetRef) => p.user === true && p.name.endsWith(`@${m.name}`)
  const procs = fitting(c.processes).sort((a, b) => Number(mine(b)) - Number(mine(a)))
  if (!c.processes.some((p) => p.name === sl.settings.process)) {
    guessed.process = true
    sl.settings.process = (procs.find((p) => mine(p) && /0\.20mm/.test(p.name)) ?? procs.find(mine) ?? procs.find((p) => /0\.20mm Standard/.test(p.name)) ?? procs[0] ?? c.processes[0])?.name ?? ''
  }
  const fils = fitting(c.filaments)
  if (!c.filaments.some((f) => f.name === sl.settings.filament)) {
    guessed.filament = true
    // Prefer the printer maker's own PLA for this printer, then generic PLA.
    const own = fils.find((f) => mine(f) && /\bPLA\b/.test(f.name)) ?? fils.find((f) => f.vendor === m.vendor && /\bPLA\b/.test(f.name) && f.name.includes('@'))
    const generic = fils.find((f) => f.name === 'Generic PLA @System')
    sl.settings.filament = (own ?? generic ?? fils.find((f) => /PLA/.test(f.name)) ?? fils[0] ?? c.filaments[0])?.name ?? ''
  }
  persist()
}

export function chooseMachine(name: string) {
  const before = machineRef()
  sl.settings.machine = name
  const m = machineRef()
  if (m && sl.catalog) {
    // Switching printers: move to that printer's matching process and filament.
    // A printer with its own presets ("… @<printer>") always starts on them.
    const hasOwn = (list: PresetRef[]) => list.some((p) => p.user && p.name.endsWith(`@${m.name}`))
    const ownFor = (name: string) => name.endsWith(`@${m.name}`)
    const proc = sl.catalog.processes.find((p) => p.name === sl.settings.process)
    if (!proc || !fitsMachine(proc, m) || (hasOwn(sl.catalog.processes) && !ownFor(proc.name))) sl.settings.process = ''
    const fil = sl.catalog.filaments.find((f) => f.name === sl.settings.filament)
    if (!fil || !fitsMachine(fil, m) || (hasOwn(sl.catalog.filaments) && !ownFor(fil.name))) sl.settings.filament = ''
  }
  ensureValidSelection()
  // The other filaments move to this printer too: its own preset of the same material, else the first filament's.
  const all = sl.catalog?.filaments ?? []
  if (sl.settings.slots)
    sl.settings.slots = sl.settings.slots.map((s, i) => {
      const f = all.find((x) => x.name === s.filament)
      if (i === 0) return { ...s, filament: sl.settings.filament }
      if (!m || (f && fitsMachine(f, m))) return s
      const same = all.find((x) => fitsMachine(x, m) && baseMaterial(x.name) === baseMaterial(s.filament))
      return { filament: same?.name ?? sl.settings.filament, color: s.color }
    })
  persist()
  void followBed()
  void followDefaults()
}

let bedFor = ''
/** Sizes the plate in the 3D view to the chosen printer's build volume. */
export async function followBed(force = false) {
  const name = sl.settings.machine
  if (!name || resin.mode === 'resin' || (bedFor === name && !force)) return
  bedFor = name
  try {
    const b = await window.api.engine.machineBed(name)
    if (b && sl.settings.machine === name && (resin.mode as string) !== 'resin') setBed(b.x, b.y, b.z)
  } catch (err) {
    console.warn(`bed size for ${name}: ${cleanError(err)}`)
    bedFor = ''
  }
}

export function openPrinterEditor(edit: string | null = null) {
  sl.editor = { edit }
}

/** After the editor saves: show the new list and pick what was saved. */
export function useSaved(catalog: PresetCatalog, machine: string, process?: string, filament?: string) {
  sl.catalog = catalog
  sl.settings.machine = machine
  if (process) sl.settings.process = process
  if (filament) sl.settings.filament = filament
  ensureValidSelection()
  persist()
  void followBed(true)
}

/** Every filament set up, first to last. */
export const colorsOf = (): FilamentSlot[] => slotsOf(sl.settings)
/** How the chosen printer changes filament. */
export const setupOf = (resolved: Record<string, string>) => colorSetup(resolved, sl.settings.machine, sl.settings.multicolor)

/** A filament preset of this material for the chosen printer, or the main one. */
const presetFor = (material: string) => {
  const main = sl.settings.filament
  // No printer yet: they follow whatever is chosen for the first filament, or a generic one of another material.
  if (!main) return /PLA/i.test(material) || !material ? '' : (sl.catalog?.filaments.find((f) => f.name === `Generic ${baseMaterial(material)} @System`)?.name ?? '')
  if (!material || baseMaterial(main) === baseMaterial(material)) return main
  const fits = (sl.catalog?.filaments ?? []).filter((f) => madeForThis(f) && baseMaterial(f.name) === baseMaterial(material))
  return (fits.find((f) => /generic/i.test(f.name)) ?? fits[0])?.name ?? main
}

onFilaments((wanted, fresh) => {
  const list = fresh ? [] : colorsOf()
  const numbers = wanted.map((w) => {
    let i = list.findIndex((s) => colorDistance(s.color, w.color) < 25 && (!w.material || baseMaterial(s.filament) === baseMaterial(presetFor(w.material))))
    if (fresh) i = -1
    if (i < 0 && list.length < MAX_SLOTS) i = list.push({ filament: list.length ? presetFor(w.material) : sl.settings.filament, color: w.color }) - 1
    // No room left: the nearest colour there is.
    if (i < 0) i = list.reduce((b, s, k) => (colorDistance(s.color, w.color) < colorDistance(list[b]!.color, w.color) ? k : b), 0)
    return i + 1
  })
  sl.settings.slots = list
  persist()
  return { numbers, colors: list.map((s) => s.color) }
})

function changedSlots() {
  persist()
  setFilamentColors(colorsOf().map((s) => s.color))
  if (sl.result) sl.stale = true
}

export function setSlot(i: number, patch: Partial<FilamentSlot>) {
  const list = colorsOf()
  if (!list[i]) return
  if (i === 0 && patch.filament) setPreset('filament', patch.filament)
  list[i] = { ...list[i]!, ...patch }
  if (patch.color) list[i]!.color = patch.color.toUpperCase()
  sl.settings.slots = list
  changedSlots()
}

export function addSlot() {
  const list = colorsOf()
  if (list.length >= MAX_SLOTS) return
  const taken = new Set(list.map((s) => s.color))
  list.push({ filament: sl.settings.filament, color: SLOT_COLORS.find((c) => !taken.has(c.toUpperCase())) ?? '#FFFFFF' })
  sl.settings.slots = list
  changedSlots()
}

export function removeSlot(i: number) {
  if (i < 1) return
  sl.settings.slots = colorsOf().filter((_, j) => j !== i)
  changedSlots()
}

export function setMulticolor(patch: MulticolorSettings) {
  sl.settings.multicolor = cleanMulticolor({ ...sl.settings.multicolor, ...patch })
  changedSlots()
}

/** Reads what is loaded in the printer's filament unit, and pairs it with the slice's colours. */
export async function loadSlots(printerId: string) {
  const job = sl.result?.jobId ?? ''
  const key = `${printerId}|${job}`
  if (sl.slotMap.printer === key) return
  sl.slotMap = { printer: key, slots: [], match: [], note: '' }
  try {
    const slots = await window.api.printers.slots(printerId)
    if (sl.slotMap.printer !== key || !slots) return
    const tools = (sl.result?.summary?.filaments ?? []).map((f, id) => ({ id, material: f.material, color: f.color, grams: f.grams })).filter((f) => f.grams === null || f.grams > 0)
    sl.slotMap.slots = slots
    sl.slotMap.match = matchSlots(tools, slots)
  } catch (err) {
    if (sl.slotMap.printer === key) sl.slotMap.note = `Couldn’t read the printer’s filament slots: ${cleanError(err)}`
  }
}

export function setMatch(tool: number, slot: number | null) {
  sl.slotMap.match = sl.slotMap.match.map((m) => (m.tool === tool ? { tool, slot } : m))
}

export function setPreset(kind: 'process' | 'filament', name: string) {
  const before = sl.settings.filament
  sl.settings[kind] = name
  guessed[kind] = false
  // Filaments that were the same as the first one follow it.
  if (kind === 'filament' && sl.settings.slots) sl.settings.slots = sl.settings.slots.map((s, i) => (i === 0 || s.filament === before ? { ...s, filament: name } : s))
  persist()
}

export function setOverride<K extends keyof SliceOverrides>(key: K, value: SliceOverrides[K] | undefined) {
  if (value === undefined || (typeof value === 'number' && !Number.isFinite(value))) delete sl.settings.overrides[key]
  else sl.settings.overrides[key] = value
  persist()
}

/** Sets (or, with undefined, drops) one engine setting from the "All settings" window. */
export function setExtra(key: string, value: string | undefined) {
  const extra = { ...(sl.settings.overrides.extra ?? {}) }
  if (value === undefined) delete extra[key]
  else extra[key] = value
  if (Object.keys(extra).length) sl.settings.overrides.extra = extra
  else delete sl.settings.overrides.extra
  persist()
}

export function clearOverrides() {
  sl.settings.overrides = {}
  persist()
}

/**
 * Applies a quality preset (Draft, Standard, Fine detail, Ultra smooth) over the current settings.
 * Returns the variable layer height to put on every part, if the preset uses one.
 */
export function applyQuality(id: QualityId, ctx: QualityContext) {
  const { overrides, adaptive } = withQuality($state.snapshot(sl.settings.overrides) as SliceOverrides, id, ctx)
  sl.settings.overrides = overrides
  persist()
  return adaptive
}

/** Applies a bed adhesion preset (mouse ears, brim, strong grip, raft) over the current settings. */
export function applyAdhesion(id: AdhesionId, ctx: AdhesionContext) {
  sl.settings.overrides = withAdhesion($state.snapshot(sl.settings.overrides) as SliceOverrides, id, ctx)
  persist()
}

export async function installEngine() {
  sl.error = null
  const s = await window.api.engine.install()
  sl.engine = s
  if (s.error) sl.error = s.error
  else if (s.source) await loadCatalog()
}

export async function importFrom(source: ImportSource) {
  sl.importing = source
  sl.importNotes = []
  sl.error = null
  try {
    const r = await window.api.engine.importSettings(source)
    if (!r.ok) {
      sl.error = r.error ?? 'Import failed.'
      return
    }
    await loadCatalog()
    if (r.settings?.machine) sl.settings.machine = r.settings.machine
    if (r.settings?.process) sl.settings.process = r.settings.process
    if (r.settings?.filament) sl.settings.filament = r.settings.filament
    if (r.settings?.overrides) sl.settings.overrides = saneOverrides({ ...r.settings.overrides })
    ensureValidSelection()
    const name = sl.candidates.find((c) => c.source === source)?.name ?? source
    sl.importNotes = [
      r.settings?.machine ? `Imported from ${name}: ${r.settings.machine}${r.importedPresets ? ` (${r.importedPresets} preset${r.importedPresets === 1 ? '' : 's'} copied)` : ''}.` : `Nothing to import from ${name}.`,
      ...r.notes,
    ]
  } catch (err) {
    sl.error = cleanError(err)
  } finally {
    sl.importing = null
  }
}

export function clearSlice() {
  sl.result = null
  sl.resultFor = null
  sl.external = false
  sl.stale = false
  shown = null
  sl.sendResult = null
  Object.assign(sl.preview, { loading: false, ready: false, on: false, layers: 0, layer: 0, layerZ: [], features: [], playing: false, done: 1 })
  getViewer()?.setPreview(null, featureColor)
}

/** The active model's layer actions, lowest first. */
export function layerActionsOf(id: string | null | undefined): LayerAction[] {
  return id ? (sl.layerActions[id] ?? []) : []
}

export function addLayerAction(a: LayerAction) {
  const id = activeModel()?.id
  if (!id || !(a.z > 0)) return
  sl.layerActions[id] = [...layerActionsOf(id).filter((x) => !(Math.abs(x.z - a.z) < 1e-6 && x.kind === a.kind)), a].sort((x, y) => x.z - y.z)
  if (sl.result) sl.stale = true
}

export function removeLayerAction(i: number) {
  const id = activeModel()?.id
  if (!id) return
  sl.layerActions[id] = layerActionsOf(id).filter((_, j) => j !== i)
  if (sl.result) sl.stale = true
}

export async function slice() {
  const meta = activeModel()
  const plate = plateForSlicing()
  if (!meta || !plate?.objects.length) {
    if (meta) sl.error = 'There is nothing to print on the plate: only modifier parts are left.'
    return
  }
  if (!sl.settings.machine || !sl.settings.process || !sl.settings.filament) {
    sl.error = 'Choose a printer, a process and a filament first.'
    return
  }
  const before = sl.result?.ok && sl.result.summary ? { name: sl.result.gcodeName ?? 'previous slice', summary: sl.result.summary, settings: sl.resultSettings } : null
  if (before) sl.previous = before
  clearSlice()
  sl.error = null
  sl.slicing = true
  sl.sliceStarted = Date.now()
  try {
    sl.sliceNotes = [
      ...plate.orphans.map((n) => `${n} doesn’t overlap any model, so it was left out.`),
      ...plate.lost.map((n) => `${n} was repaired or changed after opening, so some of its colours no longer fit and were left out. Undo the change, or paint it again.`),
    ]
    const actions = $state.snapshot(layerActionsOf(meta.id)) as LayerAction[]
    const res = await window.api.engine.slice({ name: meta.name, objects: plate.objects, layerActions: actions, settings: $state.snapshot(sl.settings) })
    if (!res.ok) {
      sl.error = res.error ?? 'Slicing failed.'
      return
    }
    if (res.renumbered) sl.sliceNotes.push(`This plate’s filaments ${res.renumbered.join(', ')} print as 1 to ${res.renumbered.length}, to fit the printer’s slots.`)
    sl.result = res
    sl.resultFor = meta.id
    sl.resultSettings = $state.snapshot(sl.settings) as SliceSettings
    const bed = res.summary?.bed
    if (bed) {
      const xs = bed.map((p) => p[0])
      const ys = bed.map((p) => p[1])
      setBed(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), res.summary?.bedHeight ?? 250)
    }
    await showPreview()
  } catch (err) {
    sl.error = cleanError(err)
  } finally {
    sl.slicing = false
  }
}

export function cancelSlice() {
  window.api.engine.cancelSlice()
}

async function showPreview() {
  const r = sl.result
  const viewer = getViewer()
  if (!r?.ok || !r.jobId || !viewer) return
  sl.preview.loading = true
  try {
    const bytes = await window.api.engine.readGcode(r.jobId)
    const p = await parseGcodeInWorker(bytes)
    if (sl.result?.jobId !== r.jobId) return
    const bed = r.summary?.bed
    const center: [number, number] | undefined = bed
      ? [(Math.min(...bed.map((q) => q[0])) + Math.max(...bed.map((q) => q[0]))) / 2, (Math.min(...bed.map((q) => q[1])) + Math.max(...bed.map((q) => q[1]))) / 2]
      : undefined
    viewer.setPreview(p, featureColor, center)
    shown = p
    viewer.onPreviewProgress = (layer, done, playing) => {
      sl.preview.layer = layer
      sl.preview.done = done
      sl.preview.playing = playing
    }
    const counts = new Map<number, number>()
    for (const f of p.featureOf) counts.set(f, (counts.get(f) ?? 0) + 1)
    Object.assign(sl.preview, {
      ready: true,
      on: true,
      layers: p.layerEnds.length,
      layer: p.layerEnds.length,
      layerZ: [...p.layerZ],
      features: p.features
        .map((name, i) => ({ name, color: featureColor(name), count: counts.get(i) ?? 0 }))
        .filter((f) => f.count > 0)
        .sort((a, b) => b.count - a.count),
      travel: false,
      playing: false,
      done: 1,
    })
    // A print in several colours opens in those colours.
    if ((r.summary?.filaments?.length ?? 0) > 1 && sl.preview.colorMode === 'feature') sl.preview.colorMode = 'filament'
    else if ((r.summary?.filaments?.length ?? 0) < 2 && sl.preview.colorMode === 'filament') sl.preview.colorMode = 'feature'
    applyColorMode()
    await tick()
    requestAnimationFrame(() => viewer.view('iso'))
  } catch (err) {
    sl.error = `Couldn’t show the preview: ${cleanError(err)}`
  } finally {
    sl.preview.loading = false
  }
}

/** Opens a G-code file from disk (from any slicer) to preview it, save it or send it to a printer. */
export async function openGcodeFile() {
  sl.error = null
  const res = await window.api.engine.openGcode()
  if (res.canceled) return
  if (!res.ok) {
    sl.error = res.error ?? 'Couldn’t open that G-code.'
    ws.sidebarOpen = true
    ws.sidebarTab = 'slice'
    return
  }
  if (sl.result?.ok && sl.result.summary) sl.previous = { name: sl.result.gcodeName ?? 'previous slice', summary: sl.result.summary, settings: sl.resultSettings }
  clearSlice()
  sl.result = res
  sl.resultFor = null
  sl.resultSettings = null
  sl.external = true
  ws.layout = ws.layout === 'browse' ? 'split' : ws.layout
  ws.sidebarOpen = true
  ws.sidebarTab = 'slice'
  await showPreview()
}

export function setPreviewOn(on: boolean) {
  sl.preview.on = on && sl.preview.ready
  if (!sl.preview.on) sl.preview.playing = false
  getViewer()?.setPreviewVisible(sl.preview.on)
}

export function setPreviewLayer(n: number) {
  sl.preview.layer = Math.max(1, Math.min(sl.preview.layers, Math.round(n)))
  sl.preview.playing = false
  sl.preview.done = sl.preview.layers ? sl.preview.layer / sl.preview.layers : 1
  getViewer()?.setPreviewLayer(sl.preview.layer)
}

/** Playback speeds: how fast the ghost nozzle moves along the path, mm/s. 1x is about a real printer's pace. */
export const PLAY_SPEEDS = [
  { label: '1×', mmS: 60 },
  { label: '10×', mmS: 600 },
  { label: '50×', mmS: 3000 },
  { label: '200×', mmS: 12000 },
  { label: '1000×', mmS: 60000 },
  { label: '5000×', mmS: 300000 },
]
const playSpeed = () => PLAY_SPEEDS[Math.max(0, Math.min(PLAY_SPEEDS.length - 1, sl.preview.speed))]!.mmS

/** Plays the print from where it is (from the bottom when it's all shown), or pauses it. */
export function togglePlayback() {
  const v = getViewer()
  if (!v || !sl.preview.ready) return
  if (sl.preview.playing) {
    v.pausePreview()
    sl.preview.playing = false
    return
  }
  if (!sl.preview.on) setPreviewOn(true)
  v.playPreview(playSpeed())
  sl.preview.playing = true
}

/** Back to the first move, ready to play from the bottom. */
export function restartPlayback() {
  getViewer()?.restartPreview()
  sl.preview.done = 0
  sl.preview.layer = 1
}

/** Scrubs playback to a point along the path (0–1). */
export function seekPlayback(f: number) {
  if (!sl.preview.on) setPreviewOn(true)
  getViewer()?.seekPreview(f)
}

export function setPlaySpeed(i: number) {
  sl.preview.speed = Math.max(0, Math.min(PLAY_SPEEDS.length - 1, i))
  localStorage.setItem('boaty.playSpeed', String(sl.preview.speed))
  getViewer()?.setPreviewSpeed(playSpeed())
}

export function setPreviewTravel(on: boolean) {
  sl.preview.travel = on
  getViewer()?.setPreviewTravel(on)
}

/** History entry for the current FDM slice. */
function fdmHistory(how: 'saved' | 'sent' | 'usb', printer: string, path?: string) {
  const s = sl.result?.summary
  const o = sl.settings.overrides
  const parts = [o.layerHeight ? `${o.layerHeight} mm layers` : sl.settings.process, o.infill !== undefined ? `${o.infill}% infill` : '', sl.settings.filament]
  void recordPrint({
    name: activeModel()?.name ?? sl.result?.gcodeName ?? 'print',
    kind: 'fdm',
    how,
    printer,
    path,
    seconds: s?.printSeconds ?? null,
    grams: s?.filamentG ?? null,
    ml: null,
    cost: printCost('fdm', s?.filamentG ?? null, s?.printSeconds ?? null)?.total ?? null,
    settings: parts.filter(Boolean).join(' · '),
  })
  useFilament(s?.filamentG ?? null)
}

/** Puts the current slice in the print queue, to send later (after the bed is cleared). */
export async function addToQueue() {
  const id = sl.result?.jobId
  if (!id) return
  const s = sl.result?.summary
  try {
    const e = await window.api.queue.add(id, {
      name: sl.external ? (sl.result?.gcodeName ?? 'print') : (activeModel()?.name ?? sl.result?.gcodeName ?? 'print'),
      fileName: sl.result?.gcodeName ?? 'print.gcode',
      seconds: s?.printSeconds ?? null,
      grams: s?.filamentG ?? null,
    })
    ws.notice = { text: `Added ${e.name} to the print queue (Library → Workshop).` }
  } catch (err) {
    sl.error = `Couldn’t add it to the queue: ${cleanError(err)}`
  }
}

/**
 * Saves the G-code. With a chosen folder it goes straight there; `ask` (or no folder yet) opens
 * the Save dialog, starting in that folder.
 */
export async function saveGcode(ask = false) {
  const id = sl.result?.jobId
  if (!id) {
    sl.error = 'Slice the model first, then save its G-code.'
    return
  }
  sl.error = null
  try {
    const r = await window.api.engine.saveGcode(id, sl.gcodeFolder && !ask ? 'folder' : 'dialog')
    if (r.ok && r.path) {
      fdmHistory('saved', sl.settings.machine, r.path)
      ws.notice = { text: `Saved ${r.path} and verified it on disk.` }
      sl.gcodeFolder = await window.api.engine.gcodeFolder()
    } else if (!r.canceled) sl.error = r.error ?? 'Saving the G-code failed.'
  } catch (err) {
    sl.error = `Saving the G-code failed: ${cleanError(err)}`
  }
}

/** Picks the folder G-code is saved to. */
export async function chooseGcodeFolder() {
  try {
    const dir = await window.api.engine.pickGcodeFolder()
    if (dir) sl.gcodeFolder = dir
  } catch (err) {
    sl.error = cleanError(err)
  }
}

export async function loadGcodeFolder() {
  sl.gcodeFolder = await window.api.engine.gcodeFolder().catch(() => null)
}

/** A short label for a folder: "E:\" stays as is, deeper folders show their last part. */
export function folderLabel(dir: string): string {
  if (/^[a-z]:\\?$/i.test(dir)) return dir.slice(0, 2) + '\\'
  return dir.split(/[\\/]/).filter(Boolean).pop() ?? dir
}

export function choosePrinter(id: string) {
  sl.printerId = id
  localStorage.setItem('boaty.printer', id)
}

export async function sendToPrinter() {
  const id = sl.result?.jobId
  const printer = sl.printers.find((p) => p.id === sl.printerId && isFdmKind(p.kind)) ?? sl.printers.find((p) => isFdmKind(p.kind))
  if (!id || !printer) return
  sl.sendResult = null
  if (printer.kind === 'serial') {
    // The port picker needs this click's user gesture, so it opens before the G-code is read.
    void startUsbPrint(() => window.api.engine.readGcode(id), sl.result?.gcodeName ?? 'print.gcode', printer.baudRate ?? 115200, () =>
      fdmHistory('usb', printer.name),
    )
    return
  }
  const mapped = sl.slotMap.printer === `${printer.id}|${id}` && sl.slotMap.slots.length ? ($state.snapshot(sl.slotMap.match) as SlotMatch[]) : undefined
  if (mapped?.some((m) => m.slot === null)) {
    sl.sendResult = { ok: false, detail: 'Choose a printer slot for every colour first.' }
    return
  }
  sl.sending = true
  try {
    sl.sendResult = await window.api.printers.send({ printerId: printer.id, jobId: id, startPrint: sl.startPrint, slots: mapped })
    if (sl.sendResult.ok) fdmHistory('sent', printer.name)
  } catch (err) {
    sl.sendResult = { ok: false, detail: cleanError(err) }
  } finally {
    sl.sending = false
  }
}
