// Timelapse from a network printer's webcam: a still every few seconds while it prints, made into
// a video when the print ends.
import type { PrinterStatus } from '../../types/slicing'
import { notify } from './workshop.svelte'

const KEY = 'boaty.timelapse'
const FPS = 30

interface Video {
  name: string
  path: string
  at: number
  frames: number
}

function load(): { printers: string[]; every: number; videos: Video[] } {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '')
    return {
      printers: Array.isArray(s.printers) ? s.printers.filter((x: unknown) => typeof x === 'string') : [],
      every: Number(s.every) >= 5 ? Number(s.every) : 20,
      videos: Array.isArray(s.videos) ? s.videos.slice(0, 20) : [],
    }
  } catch {
    return { printers: [], every: 20, videos: [] }
  }
}

export const tl = $state({
  ...load(),
  /** Recording sessions by printer id. */
  active: {} as Record<string, { id: string; frames: number; last: number; file: string | null }>,
  making: null as null | { name: string; done: number; total: number },
  leftovers: [] as { id: string; frames: number; at: number }[],
  error: '',
})

function persist() {
  localStorage.setItem(KEY, JSON.stringify({ printers: tl.printers, every: tl.every, videos: tl.videos }))
}

export const timelapseOn = () => tl.printers.length > 0

export function setTimelapse(printerId: string, on: boolean) {
  tl.printers = on ? [...new Set([...tl.printers, printerId])] : tl.printers.filter((p) => p !== printerId)
  persist()
}

export function setEvery(seconds: number) {
  tl.every = Math.max(5, Math.min(600, Math.round(seconds) || 20))
  persist()
}

export async function loadLeftovers() {
  tl.leftovers = (await window.api.timelapse.leftovers().catch(() => [])).filter((l) => !Object.values(tl.active).some((a) => a.id === l.id))
}

/** Called with each status poll for every network printer. */
export async function timelapseTick(printer: { id: string; name: string }, s: PrinterStatus) {
  if (!tl.printers.includes(printer.id)) return
  const cur = tl.active[printer.id]
  if (s.state === 'printing' && s.camera) {
    let a = cur
    if (!a) {
      a = { id: await window.api.timelapse.start(), frames: 0, last: 0, file: s.file }
      tl.active[printer.id] = a
    }
    if (Date.now() - a.last >= tl.every * 1000) {
      a.last = Date.now()
      const n = await window.api.timelapse.frame(a.id, printer.id).catch(() => null)
      if (n !== null) a.frames = n
    }
    return
  }
  if (s.state === 'paused' || s.state === 'printing' || !cur) return
  // The print ended (done, stopped, error or offline): make the video from what was recorded.
  delete tl.active[printer.id]
  const stem = `${printer.name} ${(cur.file ?? 'print').replace(/\.[^.]+$/, '')} ${new Date().toISOString().slice(0, 10)}`
  await makeVideo(cur.id, stem)
}

/** Turns a recorded session into a video (Motion-JPEG AVI, made by the main process) and saves it. */
export async function makeVideo(sessionId: string, name: string) {
  if (tl.making) return
  tl.error = ''
  const total = await window.api.timelapse.count(sessionId)
  if (total < 2) {
    await window.api.timelapse.discard(sessionId)
    return
  }
  tl.making = { name, done: 0, total }
  try {
    const r = await window.api.timelapse.make(sessionId, name, FPS)
    if (!r.ok || !r.path) throw new Error(r.error ?? 'The video could not be saved.')
    tl.videos = [{ name, path: r.path, at: Date.now(), frames: r.frames ?? total }, ...tl.videos].slice(0, 20)
    persist()
    void notify('Timelapse ready', `${name} (${((r.frames ?? total) / FPS).toFixed(1)} s)`)
  } catch (err) {
    tl.error = `The timelapse couldn’t be made: ${(err as Error).message.replace(/\.$/, '')}. The stills are kept; try again from Workshop.`
  } finally {
    tl.making = null
    void loadLeftovers()
  }
}
