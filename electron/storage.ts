// Where Boaty keeps everything: F:\Boaty by default (or a folder chosen in Settings), never the C:
// drive. That holds the app's own data (settings, printers, the slicing engine, browser data,
// jobs, the print queue) in "App data", scratch files in "Temp", and the person's files
// (Downloads, Exports, Library, Models, Timelapses) directly inside.
// What used to be on C: (%APPDATA%\Boaty and Documents\Boaty) is moved over once, and saved paths
// are pointed at the new place. A pointer file in F:\Boaty remembers a chosen folder.
import { app } from 'electron'
import { existsSync, mkdirSync } from 'node:fs'
import { join, parse } from 'node:path'
import { moveInto, readPointer, repointJson, writePointer, type StoragePointer } from './storage-move.ts'
import { workspaceRoot } from './rename-migration'

// Development runs can try the whole move on scratch folders with BOATY_TEST_STORAGE.
const testRoot = !app.isPackaged ? process.env['BOATY_TEST_STORAGE'] : undefined
export const DEFAULT_ROOT = testRoot || 'F:\\Boaty'
const POINTER = join(DEFAULT_ROOT, 'storage.json')
const APP_DATA = 'App data'
const TEMP = 'Temp'

let active: { root: string; pointer: StoragePointer; oldUserData: string } | null = null

const driveExists = (dir: string) => existsSync(parse(dir).root)

/**
 * Points Electron's folders at the storage root. Call after app.setName (and the Birdy move),
 * before the single-instance lock and before anything reads a path. Test runs that bring their own
 * folders are left alone.
 */
export function applyStorage() {
  if (!app.isPackaged && process.env['BOATY_TEST_APPDATA'] && !testRoot) return
  if (!driveExists(DEFAULT_ROOT)) return
  const pointer = readPointer(POINTER, DEFAULT_ROOT)
  // A chosen folder on a drive that isn't there right now: use the default rather than C:.
  const root = driveExists(pointer.root) ? pointer.root : DEFAULT_ROOT
  const oldUserData = app.getPath('userData')
  const userData = join(root, APP_DATA)
  const temp = join(root, TEMP)
  try {
    mkdirSync(userData, { recursive: true })
    mkdirSync(temp, { recursive: true })
  } catch {
    return
  }
  app.setPath('userData', userData)
  app.setPath('sessionData', userData)
  app.setPath('temp', temp)
  app.setPath('crashDumps', join(userData, 'Crashpad'))
  app.setPath('logs', join(userData, 'logs'))
  // Programs Boaty starts (the slicing engine) put their scratch files here too.
  process.env['TEMP'] = temp
  process.env['TMP'] = temp
  active = { root, pointer, oldUserData }
}

/**
 * Moves data from C: (the first time) or from a previously chosen folder into the storage root.
 * Call once this instance holds the single-instance lock, so no other Boaty is using the files.
 */
export function moveStorage() {
  if (!active) return
  const { root, pointer, oldUserData } = active
  const userData = join(root, APP_DATA)
  let ok = true
  const moves: [string, string][] = []
  if (!pointer.moved) {
    const oldFiles = workspaceRoot(app.getPath('documents'))
    const a = moveInto(oldUserData, userData)
    const b = moveInto(oldFiles, root, [APP_DATA, TEMP, 'storage.json'])
    ok = a.ok && b.ok
    moves.push([oldUserData, userData], [oldFiles, root])
  }
  if (pointer.previous && pointer.previous.toLowerCase() !== root.toLowerCase() && existsSync(pointer.previous)) {
    const a = moveInto(join(pointer.previous, APP_DATA), userData)
    const b = moveInto(pointer.previous, root, [APP_DATA, TEMP, 'storage.json'])
    ok = ok && a.ok && b.ok
    moves.push([join(pointer.previous, APP_DATA), userData], [pointer.previous, root])
  }
  if (moves.length) repointJson(userData, moves)
  // Done: remember it. If something couldn't be moved (a file in use), it is tried again next start.
  if (ok) writePointer(POINTER, { root, moved: true })
}

/** The folder for the person's files (Downloads, Exports, …), or null to use Documents\Boaty. */
export function filesRoot(): string | null {
  return active?.root ?? null
}

/** Where everything is kept now, and whether it is the default. */
export function storageInfo() {
  return { root: active?.root ?? null, fallback: !active }
}

/** Chooses a new storage folder: used from the next start, when the current one is moved there. */
export function chooseStorageRoot(dir: string): { ok: boolean; error?: string } {
  if (!driveExists(DEFAULT_ROOT)) return { ok: false, error: `The ${parse(DEFAULT_ROOT).root} drive isn't available to remember the choice.` }
  if (/^c:/i.test(dir)) return { ok: false, error: 'Choose a folder on another drive than C:.' }
  const current = active?.root ?? DEFAULT_ROOT
  if (dir.toLowerCase() === current.toLowerCase()) return { ok: true }
  if (dir.toLowerCase().startsWith(current.toLowerCase() + '\\')) return { ok: false, error: 'Choose a folder outside the current one.' }
  writePointer(POINTER, { root: dir, moved: true, previous: current })
  return { ok: true }
}
