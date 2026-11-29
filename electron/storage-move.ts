// Moving Boaty's folders to another drive (kept apart from Electron so it can be unit tested).
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { replacePathPrefix } from './path-prefix.ts'

/**
 * Moves everything inside `from` into `to`, merging with what is there and never overwriting a file
 * that already exists. Names in `skip` stay behind. The source is removed only once the copy has
 * finished; if the copy fails part-way, the source is left as it was (the copy can be tried again
 * and won't overwrite what already arrived).
 */
export function moveInto(from: string, to: string, skip: string[] = []): { ok: boolean; error?: string } {
  if (!existsSync(from)) return { ok: true }
  const lower = skip.map((s) => s.toLowerCase())
  try {
    mkdirSync(to, { recursive: true })
    const names = readdirSync(from).filter((n) => !lower.includes(n.toLowerCase()))
    for (const n of names) cpSync(join(from, n), join(to, n), { recursive: true, force: false, errorOnExist: false, preserveTimestamps: true })
    for (const n of names) rmSync(join(from, n), { recursive: true, force: true, maxRetries: 2 })
    // The emptied folder itself goes too (unless something was skipped or couldn't be removed).
    if (!readdirSync(from).length) rmSync(from, { recursive: true, force: true })
    return { ok: true }
  } catch (err) {
    return { ok: false, error: (err as Error).message }
  }
}

/** Points saved paths (JSON files directly in `dir`) from each old folder to its new one. */
export function repointJson(dir: string, moves: [string, string][]) {
  let names: string[] = []
  try {
    names = readdirSync(dir).filter((n) => n.toLowerCase().endsWith('.json'))
  } catch {
    return
  }
  for (const name of names) {
    const file = join(dir, name)
    try {
      const text = readFileSync(file, 'utf8')
      let next = text
      for (const [from, to] of moves) next = replacePathPrefix(next, from, to)
      if (next !== text) writeFileSync(file, next)
    } catch {
      /* a file we can't read or write keeps its old paths */
    }
  }
}

export interface StoragePointer {
  /** Where Boaty keeps everything. */
  root: string
  /** Whether the data that used to be on C: has been moved here. */
  moved: boolean
  /** A previous location still to be moved into `root` (after choosing a new folder). */
  previous?: string
}

export function readPointer(file: string, fallbackRoot: string): StoragePointer {
  try {
    const p = JSON.parse(readFileSync(file, 'utf8')) as Partial<StoragePointer>
    if (typeof p.root === 'string' && p.root.trim()) return { root: p.root, moved: !!p.moved, previous: typeof p.previous === 'string' ? p.previous : undefined }
  } catch {
    /* none yet */
  }
  return { root: fallbackRoot, moved: false }
}

export function writePointer(file: string, p: StoragePointer) {
  try {
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, JSON.stringify(p, null, 2))
  } catch {
    /* tried again next start */
  }
}
