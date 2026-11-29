// Timelapse from a network printer's webcam: Boaty saves a still every few seconds while it
// prints, and the window turns them into a video when the print ends.
import { app, shell } from 'electron'
import { existsSync } from 'node:fs'
import { mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { printerSnapshot } from './printers'
import { sanitizeFileName, workspaceDirs } from './file-system'

const MAX_FRAMES = 6000
const MAX_VIDEO = 2 * 1024 ** 3 - 1024 * 1024
const ID = /^[0-9a-f-]{36}$/i

const root = () => join(app.getPath('userData'), 'timelapse-frames')
const sessionDir = (id: unknown) => {
  if (typeof id !== 'string' || !ID.test(id)) throw new Error('Unknown timelapse.')
  return join(root(), id)
}

export async function startTimelapse() {
  const id = crypto.randomUUID()
  await mkdir(sessionDir(id), { recursive: true })
  return id
}

/** Saves one webcam still; returns the frame count, or null when there was no picture. */
export async function timelapseFrame(id: unknown, printerId: unknown): Promise<number | null> {
  const dir = sessionDir(id)
  if (typeof printerId !== 'string' || !existsSync(dir)) return null
  const n = (await readdir(dir)).length
  if (n >= MAX_FRAMES) return n
  const url = await printerSnapshot(printerId)
  const m = url ? /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(url) : null
  if (!m) return null
  const ext = m[1] === 'jpeg' ? 'jpg' : m[1]
  await writeFile(join(dir, `frame_${String(n).padStart(5, '0')}.${ext}`), Buffer.from(m[2]!, 'base64'))
  return n + 1
}

export async function timelapseCount(id: unknown) {
  const dir = sessionDir(id)
  return existsSync(dir) ? (await readdir(dir)).length : 0
}

/** Width and height from a JPEG's start-of-frame marker, or null for anything else. */
export function jpegSize(b: Buffer): { w: number; h: number } | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null
  let o = 2
  while (o + 9 < b.length) {
    if (b[o] !== 0xff) return null
    const marker = b[o + 1]!
    const len = b.readUInt16BE(o + 2)
    // SOF0–SOF15 except DHT (C4), JPG (C8) and DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { h: b.readUInt16BE(o + 5), w: b.readUInt16BE(o + 7) }
    o += 2 + len
  }
  return null
}

const fourcc = (s: string) => Buffer.from(s, 'ascii')
const u32 = (v: number) => {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(v >>> 0)
  return b
}
const chunk = (id: string, data: Buffer) => Buffer.concat([fourcc(id), u32(data.length), data, data.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)])
const list = (type: string, ...parts: Buffer[]) => {
  const body = Buffer.concat([fourcc(type), ...parts])
  return Buffer.concat([fourcc('LIST'), u32(body.length), body])
}

/** The AVI headers for `frames` Motion-JPEG frames of w×h at `fps`. `moviSize` is the movi list's data size. */
export function aviHeader(w: number, h: number, fps: number, frames: number, maxFrame: number, moviSize: number, idxSize: number) {
  const avih = Buffer.alloc(56)
  avih.writeUInt32LE(Math.round(1_000_000 / fps), 0)
  avih.writeUInt32LE(maxFrame * fps, 4)
  avih.writeUInt32LE(0x10, 12) // AVIF_HASINDEX
  avih.writeUInt32LE(frames, 16)
  avih.writeUInt32LE(1, 24)
  avih.writeUInt32LE(maxFrame, 28)
  avih.writeUInt32LE(w, 32)
  avih.writeUInt32LE(h, 36)
  const strh = Buffer.alloc(56)
  fourcc('vids').copy(strh, 0)
  fourcc('MJPG').copy(strh, 4)
  strh.writeUInt32LE(1, 20) // scale
  strh.writeUInt32LE(fps, 24) // rate
  strh.writeUInt32LE(frames, 32)
  strh.writeUInt32LE(maxFrame, 36)
  strh.writeInt32LE(-1, 40)
  strh.writeUInt16LE(w, 52)
  strh.writeUInt16LE(h, 54)
  const strf = Buffer.alloc(40)
  strf.writeUInt32LE(40, 0)
  strf.writeInt32LE(w, 4)
  strf.writeInt32LE(h, 8)
  strf.writeUInt16LE(1, 12)
  strf.writeUInt16LE(24, 14)
  fourcc('MJPG').copy(strf, 16)
  strf.writeUInt32LE(w * h * 3, 20)
  const hdrl = list('hdrl', chunk('avih', avih), list('strl', chunk('strh', strh), chunk('strf', strf)))
  const riffSize = 4 + hdrl.length + 12 + moviSize + 8 + idxSize
  return Buffer.concat([fourcc('RIFF'), u32(riffSize), fourcc('AVI '), hdrl, fourcc('LIST'), u32(4 + moviSize), fourcc('movi')])
}

/**
 * Makes the stills into a Motion-JPEG AVI in Documents/Boaty/Timelapses (plays in Windows' Media
 * Player, VLC and video editors) and removes the stills. Stills of another size are left out.
 */
export async function timelapseMake(id: unknown, name: unknown, fps: unknown): Promise<{ ok: boolean; path?: string; frames?: number; error?: string }> {
  const dir = sessionDir(id)
  const rate = typeof fps === 'number' && fps >= 1 && fps <= 60 ? Math.round(fps) : 30
  const names = (await readdir(dir)).filter((n) => n.endsWith('.jpg')).sort()
  // First pass: sizes, so the headers can be written before the frames.
  let size: { w: number; h: number } | null = null
  const use: { name: string; len: number }[] = []
  let total = 0
  for (const n of names) {
    const b = await readFile(join(dir, n))
    const s = jpegSize(b)
    if (!s) continue
    size ??= s
    if (s.w !== size.w || s.h !== size.h) continue
    if (total + b.length + 16 > MAX_VIDEO) break
    use.push({ name: n, len: b.length })
    total += 8 + b.length + (b.length % 2)
  }
  if (!size || use.length < 2) return { ok: false, error: 'There aren’t enough webcam pictures to make a video' }
  const outDir = join(workspaceDirs().root, 'Timelapses')
  await mkdir(outDir, { recursive: true })
  const stem = sanitizeFileName(typeof name === 'string' ? name : 'timelapse').replace(/\.[^.]+$/, '').slice(0, 80) || 'timelapse'
  let path = join(outDir, `${stem}.avi`)
  for (let k = 2; existsSync(path) && k < 1000; k++) path = join(outDir, `${stem} (${k}).avi`)
  const maxFrame = Math.max(...use.map((u) => u.len))
  const idx = Buffer.alloc(16 * use.length)
  const fh = await open(`${path}.partial`, 'w')
  try {
    await fh.write(aviHeader(size.w, size.h, rate, use.length, maxFrame, total, idx.length))
    let off = 4 // offsets count from the 'movi' fourcc
    for (let i = 0; i < use.length; i++) {
      const b = await readFile(join(dir, use[i]!.name))
      await fh.write(chunk('00dc', b))
      fourcc('00dc').copy(idx, i * 16)
      idx.writeUInt32LE(0x10, i * 16 + 4)
      idx.writeUInt32LE(off, i * 16 + 8)
      idx.writeUInt32LE(b.length, i * 16 + 12)
      off += 8 + b.length + (b.length % 2)
    }
    await fh.write(Buffer.concat([fourcc('idx1'), u32(idx.length), idx]))
  } finally {
    await fh.close()
  }
  await rename(`${path}.partial`, path)
  await rm(dir, { recursive: true, force: true }).catch(() => {})
  return { ok: true, path, frames: use.length }
}

export async function timelapseDiscard(id: unknown) {
  await rm(sessionDir(id), { recursive: true, force: true }).catch(() => {})
}

/** Sessions with frames left over (Boaty closed mid-print, or the video wasn't made). */
export async function timelapseLeftovers() {
  if (!existsSync(root())) return []
  const out: { id: string; frames: number; at: number }[] = []
  for (const id of await readdir(root())) {
    if (!ID.test(id)) continue
    const dir = join(root(), id)
    const frames = (await readdir(dir)).length
    if (!frames) {
      await rm(dir, { recursive: true, force: true }).catch(() => {})
      continue
    }
    out.push({ id, frames, at: (await stat(dir)).mtimeMs })
  }
  return out
}

export function revealTimelapse(path: unknown) {
  if (typeof path !== 'string') return
  const dir = join(workspaceDirs().root, 'Timelapses')
  if (path.startsWith(dir) && existsSync(path)) shell.showItemInFolder(path)
}
