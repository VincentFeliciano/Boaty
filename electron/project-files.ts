import { dialog, type BrowserWindow } from 'electron'
import { open, readFile, rename, rm, stat } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { sanitizeFileName } from './file-system'

/** A Boaty project: every open plate, its parts, paint, modifiers and settings, in one file. */
const EXT = 'boaty'
const MAX_PROJECT_BYTES = 2 * 1024 * 1024 * 1024

export async function saveProject(win: BrowserWindow, req: unknown, exportsDir: string) {
  const r = req as { suggestedName?: unknown; data?: unknown }
  if (!(r?.data instanceof Uint8Array) || !r.data.byteLength || r.data.byteLength > MAX_PROJECT_BYTES) return { ok: false, error: 'There is nothing to save.' }
  const name = sanitizeFileName(String(r.suggestedName ?? 'project')).replace(/\.[^.]+$/, '') || 'project'
  const res = await dialog.showSaveDialog(win, {
    title: 'Save project',
    defaultPath: join(exportsDir, `${name}.${EXT}`),
    filters: [{ name: 'Boaty project', extensions: [EXT] }],
  })
  if (res.canceled || !res.filePath) return { ok: false, canceled: true }
  let target = res.filePath
  if (extname(target).toLowerCase() !== `.${EXT}`) target += `.${EXT}`
  const tmp = `${target}.partial`
  try {
    const fh = await open(tmp, 'w')
    try {
      await fh.write(r.data)
    } finally {
      await fh.close()
    }
    await rename(tmp, target)
    return { ok: true, path: target }
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => {})
    return { ok: false, error: `Couldn’t save the project: ${(err as Error).message}` }
  }
}

export async function openProject(win: BrowserWindow, exportsDir: string) {
  const res = await dialog.showOpenDialog(win, {
    title: 'Open project',
    defaultPath: exportsDir,
    properties: ['openFile'],
    filters: [{ name: 'Boaty project', extensions: [EXT] }],
  })
  const path = res.filePaths[0]
  if (res.canceled || !path) return null
  const s = await stat(path)
  if (!s.isFile() || s.size > MAX_PROJECT_BYTES) throw new Error('That file is too large to be a Boaty project.')
  return { name: basename(path), data: new Uint8Array(await readFile(path)) }
}
