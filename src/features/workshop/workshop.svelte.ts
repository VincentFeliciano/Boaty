// The print room: filament spools, maintenance reminders, notification settings, the print
// queue, and a watcher that notices when a printer finishes or fails a print.
import type { HistoryEntry, QueueEntry } from '../../types/ipc'
import type { PrinterStatus } from '../../types/slicing'
import { history } from '../history/history.svelte'

export interface Spool {
  id: string
  name: string
  material: string
  color: string
  /** Filament on a full spool (g). */
  totalG: number
  usedG: number
  /** Price of the spool, for the cost per gram (0 = use the general filament price). */
  price: number
}

export interface Maintenance {
  id: string
  task: string
  /** Printer name; '' = every printer. */
  printer: string
  everyHours: number
  /** When it was last done (ms). Hours of printing since then count towards the next time. */
  doneAt: number
}

export interface NotifySettings {
  desktop: boolean
  phone: boolean
  /** ntfy server ('' = ntfy.sh) and topic. */
  server: string
  topic: string
}

const KEY = 'boaty.workshop'

interface Saved {
  spools: Spool[]
  activeSpool: string | null
  maintenance: Maintenance[]
  notify: NotifySettings
}

const DEFAULT_MAINTENANCE = (now: number): Maintenance[] => [
  { id: crypto.randomUUID(), task: 'Clean the build plate with soap and water', printer: '', everyHours: 30, doneAt: now },
  { id: crypto.randomUUID(), task: 'Check belt tension', printer: '', everyHours: 200, doneAt: now },
  { id: crypto.randomUUID(), task: 'Lubricate rods and lead screws', printer: '', everyHours: 150, doneAt: now },
  { id: crypto.randomUUID(), task: 'Check the nozzle for wear; replace if worn', printer: '', everyHours: 500, doneAt: now },
  { id: crypto.randomUUID(), task: 'Tighten frame screws and check the bed level', printer: '', everyHours: 300, doneAt: now },
]

function load(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '') as Partial<Saved>
    if (s && typeof s === 'object') {
      return {
        spools: Array.isArray(s.spools) ? s.spools.filter((x) => x && typeof x.id === 'string') : [],
        activeSpool: typeof s.activeSpool === 'string' ? s.activeSpool : null,
        maintenance: Array.isArray(s.maintenance) ? s.maintenance.filter((x) => x && typeof x.id === 'string') : DEFAULT_MAINTENANCE(Date.now()),
        notify: { desktop: s.notify?.desktop !== false, phone: !!s.notify?.phone, server: s.notify?.server ?? '', topic: s.notify?.topic ?? '' },
      }
    }
  } catch {
    /* first run */
  }
  return { spools: [], activeSpool: null, maintenance: DEFAULT_MAINTENANCE(Date.now()), notify: { desktop: true, phone: false, server: '', topic: '' } }
}

export const workshop = $state({
  ...load(),
  queue: [] as QueueEntry[],
  /** Last few things the watcher noticed, newest first (shown in the Workshop tab). */
  events: [] as { at: number; text: string }[],
})

function persist() {
  const { spools, activeSpool, maintenance, notify } = $state.snapshot(workshop)
  localStorage.setItem(KEY, JSON.stringify({ spools, activeSpool, maintenance, notify }))
}

// ---- Spools -----------------------------------------------------------------

export const spoolLeft = (s: Spool) => Math.max(0, s.totalG - s.usedG)
export const activeSpool = () => workshop.spools.find((s) => s.id === workshop.activeSpool) ?? null

export function addSpool(s: Omit<Spool, 'id' | 'usedG'> & { usedG?: number }) {
  const spool: Spool = { id: crypto.randomUUID(), usedG: 0, ...s }
  workshop.spools.push(spool)
  if (!workshop.activeSpool) workshop.activeSpool = spool.id
  persist()
  return spool
}

export function updateSpool(id: string, patch: Partial<Omit<Spool, 'id'>>) {
  const s = workshop.spools.find((x) => x.id === id)
  if (!s) return
  Object.assign(s, patch)
  s.usedG = Math.max(0, Number(s.usedG) || 0)
  s.totalG = Math.max(1, Number(s.totalG) || 1000)
  persist()
}

export function removeSpool(id: string) {
  workshop.spools = workshop.spools.filter((s) => s.id !== id)
  if (workshop.activeSpool === id) workshop.activeSpool = workshop.spools[0]?.id ?? null
  persist()
}

export function setActiveSpool(id: string | null) {
  workshop.activeSpool = id
  persist()
}

/** Takes a print's filament off the spool in use. */
export function useFilament(grams: number | null) {
  const s = activeSpool()
  if (!s || !grams || !(grams > 0)) return
  s.usedG = Math.round((s.usedG + grams) * 10) / 10
  persist()
}

// ---- Maintenance --------------------------------------------------------------

/** Hours printed since `since` on `printer` ('' = all), from the print history. Failed prints count too. */
export function hoursSince(entries: HistoryEntry[], since: number, printer: string) {
  let s = 0
  for (const e of entries) {
    if (e.at <= since || e.kind !== 'fdm') continue
    if (printer && e.printer !== printer) continue
    s += e.seconds ?? 0
  }
  return s / 3600
}

export function maintenanceStatus(m: Maintenance, entries: HistoryEntry[] = history.entries) {
  const used = hoursSince(entries, m.doneAt, m.printer)
  return { used, left: m.everyHours - used, due: used >= m.everyHours }
}

export const dueMaintenance = () => workshop.maintenance.filter((m) => maintenanceStatus(m).due)

export function addMaintenance(task: string, everyHours: number, printer = '') {
  if (!task.trim() || !(everyHours > 0)) return
  workshop.maintenance.push({ id: crypto.randomUUID(), task: task.trim().slice(0, 200), printer, everyHours, doneAt: Date.now() })
  persist()
}

export function maintenanceDone(id: string) {
  const m = workshop.maintenance.find((x) => x.id === id)
  if (!m) return
  m.doneAt = Date.now()
  persist()
}

export function updateMaintenance(id: string, patch: Partial<Omit<Maintenance, 'id'>>) {
  const m = workshop.maintenance.find((x) => x.id === id)
  if (!m) return
  Object.assign(m, patch)
  m.everyHours = Math.max(1, Number(m.everyHours) || 1)
  persist()
}

export function removeMaintenance(id: string) {
  workshop.maintenance = workshop.maintenance.filter((m) => m.id !== id)
  persist()
}

// ---- Notifications --------------------------------------------------------------

export function setNotify(patch: Partial<NotifySettings>) {
  Object.assign(workshop.notify, patch)
  persist()
}

export const wantsWatching = () => workshop.notify.desktop || (workshop.notify.phone && !!workshop.notify.topic)

/** Sends a notification wherever the user turned them on. */
export async function notify(title: string, body: string) {
  workshop.events.unshift({ at: Date.now(), text: `${title}${body ? ` — ${body}` : ''}` })
  if (workshop.events.length > 20) workshop.events.length = 20
  const n = workshop.notify
  if (n.desktop) void window.api.notify.desktop(title, body).catch(() => {})
  if (n.phone && n.topic) void window.api.notify.phone(n.server, n.topic, title, body).catch(() => {})
}

export async function testPhone() {
  const n = workshop.notify
  return window.api.notify.phone(n.server, n.topic, 'Boaty test', 'Notifications from Boaty reach this phone.')
}

// ---- Watching printers --------------------------------------------------------------

const last: Record<string, PrinterStatus['state']> = {}

/** The newest sent print to this printer that has no outcome yet (within two days). */
function openEntry(printer: string): HistoryEntry | undefined {
  const cutoff = Date.now() - 2 * 24 * 3600_000
  return history.entries.find((e) => e.printer === printer && e.at > cutoff && e.outcome === null && (e.how === 'sent' || e.how === 'usb'))
}

const nextInQueue = (printer: string) => workshop.queue.find((q) => !q.printer || q.printer === printer)

/**
 * Called with every status poll. When a print ends, says so, records the outcome in the history,
 * and points at the next print in the queue.
 */
export function watchStatus(printer: { id: string; name: string }, s: PrinterStatus) {
  const was = last[printer.id]
  last[printer.id] = s.state
  if (!was || was === s.state) return
  const active = was === 'printing' || was === 'paused'
  if (!active) return
  const file = s.file ? ` (${s.file})` : ''
  const next = nextInQueue(printer.name)
  const queueLine = next ? ` Next in the queue: ${next.name}. Clear the bed, then start it from Workshop.` : ''
  if (s.state === 'done' || (s.state === 'idle' && (s.progress ?? 0) >= 0.99)) {
    void notify(`${printer.name} finished printing`, `Done${file}.${queueLine}`)
    const e = openEntry(printer.name)
    if (e) void window.api.history.update(e.id, { outcome: 'ok' })
  } else if (s.state === 'error') {
    void notify(`${printer.name} stopped with an error`, `${s.detail || 'Check the printer.'}${file}`)
    const e = openEntry(printer.name)
    if (e) void window.api.history.update(e.id, { outcome: 'failed', note: e.note || `Printer error: ${s.detail}`.slice(0, 200) })
  } else if (s.state === 'idle') {
    void notify(`${printer.name} stopped printing`, `The print was cancelled or ended early${file}.${queueLine}`)
  } else if (s.state === 'offline') {
    void notify(`${printer.name} went offline`, `It stopped answering during a print${file}.`)
  }
}

/** Tells the user when a USB print has finished sending. */
export function usbFinished(name: string, ok: boolean, detail: string) {
  void notify(ok ? `USB print sent: ${name}` : `USB print stopped: ${name}`, detail)
}

// ---- Queue --------------------------------------------------------------------

export function initWorkshop() {
  const off = window.api.queue.onChange((q) => (workshop.queue = q))
  void window.api.queue.list().then((q) => (workshop.queue = q))
  return off
}
