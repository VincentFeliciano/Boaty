// The Engines folder: compiled engine files (.wasm) that Boaty's Blood engine slot can use for its heavy math.
// Only read here. A file runs sealed off in a worker, with no access to the computer, and only after
// it has given the same answers as Boaty's own code (src/engine/engineCheck.ts).
import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { workspaceDirs } from './file-system'

const MAX_BYTES = 32 * 1024 * 1024

export function enginesDir() {
  const dir = join(workspaceDirs().root, 'Engines')
  mkdirSync(dir, { recursive: true })
  const note = join(dir, 'Read me.txt')
  if (!existsSync(note))
    writeFileSync(note, 'Put a new engine file (.wasm) in this folder, then press "Look for new engines" in Boaty.\r\nIt is tried against the original engine first, and refused if its results differ.\r\n')
  return dir
}

export async function listEngines() {
  const dir = join(workspaceDirs().root, 'Engines')
  if (!existsSync(dir)) return []
  const out: { name: string; bytes: Uint8Array }[] = []
  for (const f of await readdir(dir, { withFileTypes: true })) {
    if (!f.isFile() || !/\.wasm$/i.test(f.name)) continue
    const path = join(dir, f.name)
    if ((await stat(path)).size > MAX_BYTES) continue
    out.push({ name: f.name, bytes: new Uint8Array(await readFile(path)) })
  }
  return out.sort((a, b) => a.name.localeCompare(b.name)).slice(0, 12)
}
