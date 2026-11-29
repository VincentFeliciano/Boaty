// Print-room helpers that need the main process: desktop and phone notifications, and the print
// queue (G-code kept on disk until it is sent to a printer).
import { app, Notification, type BrowserWindow } from 'electron'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { QueueEntry } from '../src/types/ipc'
import { sendToPrinter } from './printers'

/** A desktop notification. Clicking it brings Boaty to the front. */
export function notifyDesktop(win: BrowserWindow | null, title: unknown, body: unknown) {
  if (typeof title !== 'string' || !Notification.isSupported()) return false
  const n = new Notification({ title: title.slice(0, 120), body: typeof body === 'string' ? body.slice(0, 400) : '', silent: false })
  n.on('click', () => {
    if (!win || win.isDestroyed()) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  })
  n.show()
  return true
}

const TOPIC = /^[A-Za-z0-9_-]{6,64}$/

/**
 * A phone notification through ntfy (the free ntfy.sh service, or the user's own server).
 * Only the title and message go out; the user chose the topic and turned this on.
 */
export async function notifyPhone(server: unknown, topic: unknown, title: unknown, body: unknown): Promise<{ ok: boolean; detail: string }> {
  if (typeof topic !== 'string' || !TOPIC.test(topic)) return { ok: false, detail: 'The topic must be 6–64 letters, numbers, - or _.' }
  let base: URL
  try {
    base = new URL(typeof server === 'string' && server.trim() ? server.trim() : 'https://ntfy.sh')
  } catch {
    return { ok: false, detail: 'That server address isn’t valid.' }
  }
  if (base.protocol !== 'https:') return { ok: false, detail: 'The server must use https.' }
  try {
    const res = await fetch(new URL(`/${topic}`, base), {
      method: 'POST',
      headers: { Title: asciiHeader(typeof title === 'string' ? title : 'Boaty'), Tags: 'printer' },
      body: typeof body === 'string' ? body.slice(0, 1000) : '',
      signal: AbortSignal.timeout(10_000),
    })
    return res.ok ? { ok: true, detail: 'Sent.' } : { ok: false, detail: `The server answered ${res.status}.` }
  } catch (err) {
    return { ok: false, detail: `Couldn’t reach the server: ${(err as Error).message}` }
  }
}

/** HTTP headers must be plain ASCII. */
const asciiHeader = (s: string) => s.replace(/[’‘]/g, "'").replace(/[^\x20-\x7e]/g, '').slice(0, 120) || 'Boaty'

const MAX_QUEUE = 100

/** The print queue: each entry's G-code is copied into userData/print-queue when it is added. */
export class PrintQueue {
  private dir = join(app.getPath('userData'), 'print-queue')
  private file = join(this.dir, 'queue.json')
  private entries: QueueEntry[] = []
  private loaded: Promise<void>
  private writing: Promise<void> = Promise.resolve()

  constructor(private win: BrowserWindow) {
    this.loaded = readFile(this.file, 'utf8')
      .then((t) => {
        const data = JSON.parse(t) as unknown
        if (Array.isArray(data)) this.entries = data.filter((e) => e && typeof e.id === 'string' && existsSync(this.path(e.id)))
      })
      .catch(() => {})
  }

  private path(id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error('Unknown queue entry.')
    return join(this.dir, `${id}.gcode`)
  }

  async list() {
    await this.loaded
    return this.entries
  }

  /** Copies a finished slice into the queue. */
  async add(gcodePath: string, meta: unknown) {
    await this.loaded
    if (this.entries.length >= MAX_QUEUE) throw new Error(`The queue holds up to ${MAX_QUEUE} prints.`)
    const m = (meta ?? {}) as Partial<QueueEntry>
    const id = crypto.randomUUID()
    await mkdir(this.dir, { recursive: true })
    await copyFile(gcodePath, this.path(id))
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
    const e: QueueEntry = {
      id,
      at: Date.now(),
      name: (typeof m.name === 'string' ? m.name : 'print').slice(0, 200),
      fileName: (typeof m.fileName === 'string' ? m.fileName : 'print.gcode').replace(/[^\w.\- ]+/g, '_').slice(0, 120),
      printer: typeof m.printer === 'string' ? m.printer.slice(0, 80) : '',
      seconds: num(m.seconds),
      grams: num(m.grams),
      size: (await stat(this.path(id))).size,
    }
    this.entries.push(e)
    await this.save()
    return e
  }

  async remove(id: unknown) {
    await this.loaded
    if (typeof id !== 'string') return
    this.entries = this.entries.filter((x) => x.id !== id)
    await rm(this.path(id), { force: true }).catch(() => {})
    await this.save()
  }

  async move(id: unknown, by: unknown) {
    await this.loaded
    const i = this.entries.findIndex((x) => x.id === id)
    const j = i + (by === -1 ? -1 : 1)
    if (i < 0 || j < 0 || j >= this.entries.length) return
    const [e] = this.entries.splice(i, 1)
    this.entries.splice(j, 0, e!)
    await this.save()
  }

  /** Assigns an entry to a printer ('' = any). */
  async assign(id: unknown, printer: unknown) {
    await this.loaded
    const e = this.entries.find((x) => x.id === id)
    if (!e || typeof printer !== 'string') return
    e.printer = printer.slice(0, 80)
    await this.save()
  }

  /** Sends an entry to a printer; on success it leaves the queue. */
  async send(id: unknown, printerId: unknown, start: unknown) {
    await this.loaded
    const e = this.entries.find((x) => x.id === id)
    if (!e || typeof printerId !== 'string') return { ok: false, detail: 'That print is no longer in the queue.' }
    // Upload under its real name, not the queue's id.
    const named = join(app.getPath('temp'), `boaty-queue-${e.id}`, e.fileName.endsWith('.gcode') ? e.fileName : `${e.fileName}.gcode`)
    await mkdir(join(named, '..'), { recursive: true })
    await copyFile(this.path(e.id), named)
    try {
      const r = await sendToPrinter(printerId, named, start === true)
      if (r.ok) await this.remove(e.id)
      return r
    } finally {
      await rm(join(named, '..'), { recursive: true, force: true }).catch(() => {})
    }
  }

  private save() {
    this.writing = this.writing
      .then(async () => {
        await mkdir(this.dir, { recursive: true })
        const tmp = `${this.file}.partial`
        await writeFile(tmp, JSON.stringify(this.entries))
        await rename(tmp, this.file)
      })
      .catch(() => {})
    if (!this.win.isDestroyed()) this.win.webContents.send('queue:changed', this.entries)
    return this.writing
  }
}
