import { app, dialog, shell, type BrowserWindow } from 'electron'
import { open, rename, rm, stat } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { sanitizeFileName } from './file-system'

const MAX_RESIN_BYTES = 4 * 1024 * 1024 * 1024
const saved = new Set<string>()
/** The folder picked for batch slicing. Only ever set from the folder dialog (or by a test run of the dev copy). */
let batchFolder: string | null = null

export async function pickBatchFolder(win: BrowserWindow, exportsDir: string) {
  // Unattended test runs of the dev copy only.
  const test = process.env['BOATY_TEST_BATCH']
  if (!app.isPackaged && test) return (batchFolder = test)
  const res = await dialog.showOpenDialog(win, { title: 'Where to save the sliced files', defaultPath: batchFolder ?? exportsDir, properties: ['openDirectory', 'createDirectory'] })
  if (res.canceled || !res.filePaths[0]) return null
  return (batchFolder = res.filePaths[0])
}

/** A name in the batch folder that nothing has yet. */
async function freeName(folder: string, name: string, ext: string) {
  const stem = name.slice(0, name.length - extname(name).length)
  for (let n = 1; ; n++) {
    const p = join(folder, `${stem}${n > 1 ? ` (${n})` : ''}.${ext}`)
    if (!(await stat(p).catch(() => null))) return p
  }
}

/** Pieces are gathered into writes this big: many small ones are slow on a USB stick. */
const CHUNK = 4 * 1024 * 1024

/** Writes all pieces, in big writes, and tells how far it is. */
async function writeParts(path: string, parts: Uint8Array[], total: number, progress: (done: number) => void) {
  const fh = await open(path, 'w')
  try {
    const buf = Buffer.allocUnsafe(Math.max(1, Math.min(CHUNK, total)))
    let fill = 0
    let done = 0
    const flush = async () => {
      for (let o = 0; o < fill; ) {
        const { bytesWritten } = await fh.write(buf, o, fill - o)
        if (!bytesWritten) throw new Error('The drive stopped taking data.')
        o += bytesWritten
      }
      done += fill
      fill = 0
      progress(done / total)
    }
    for (const p of parts)
      for (let o = 0; o < p.byteLength; ) {
        const n = Math.min(buf.length - fill, p.byteLength - o)
        buf.set(p.subarray(o, o + n), fill)
        fill += n
        o += n
        if (fill === buf.length) await flush()
      }
    if (fill) await flush()
    // Really on the drive before it gets its name, so it is safe to take the stick out after "Saved".
    await fh.sync()
  } finally {
    await fh.close()
  }
}

/** Saves a sliced resin file (sent in pieces) through a Save dialog, writing atomically. */
export async function saveResinFile(win: BrowserWindow, req: unknown, exportsDir: string) {
  const r = req as { suggestedName?: unknown; parts?: unknown }
  const parts = r?.parts
  if (!Array.isArray(parts) || !parts.length || !parts.every((p) => p instanceof Uint8Array)) return { ok: false, error: 'There is no sliced file to save.' }
  const total = (parts as Uint8Array[]).reduce((s, p) => s + p.byteLength, 0)
  if (total > MAX_RESIN_BYTES) return { ok: false, error: 'The sliced file is too large.' }
  const suggested = sanitizeFileName(String(r.suggestedName ?? 'print.goo'))
  // The slicer names the file for the printer's format.
  const ext = (/\.(goo|ctb|pwmx|pwma|pwmo|pwms|pwmb|pmx2|pm3|pm3m|pm3r|pm3n|pm5)$/i.exec(suggested)?.[1] ?? 'goo').toLowerCase()
  const label = ext === 'ctb' ? 'Chitubox CTB' : ext === 'goo' ? 'Elegoo GOO' : `Anycubic ${ext.toUpperCase()}`
  let target: string
  if ((r as { batch?: unknown }).batch === true) {
    if (!batchFolder) return { ok: false, error: 'Choose a folder first.' }
    target = await freeName(batchFolder, suggested, ext)
  } else {
  const res = await dialog.showSaveDialog(win, {
    title: 'Save resin print file',
    defaultPath: join(exportsDir, suggested),
    filters: [{ name: label, extensions: [ext] }],
  })
  if (res.canceled || !res.filePath) return { ok: false, canceled: true }
  target = res.filePath
  if (extname(target).toLowerCase() !== `.${ext}`) target += `.${ext}`
  }
  const tmp = `${target}.partial`
  try {
    await writeParts(tmp, parts as Uint8Array[], total, (done) => {
      if (!win.isDestroyed()) win.webContents.send('resin:save-progress', done)
    })
    await rename(tmp, target)
    saved.add(target)
    return { ok: true, path: target }
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => {})
    const code = (err as NodeJS.ErrnoException).code
    const msg =
      code === 'EACCES' || code === 'EPERM' ? 'Permission denied. Choose a folder you can write to.' : code === 'ENOSPC' ? 'Not enough disk space.' : (err as Error).message
    return { ok: false, error: msg }
  }
}

/** Shows a file this session saved in File Explorer (e.g. to copy it to the printer's USB stick). */
export function revealResinFile(path: unknown) {
  if (typeof path === 'string' && saved.has(path)) shell.showItemInFolder(path)
}
