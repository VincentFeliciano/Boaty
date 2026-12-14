// Batch pre-supporting from the command line, for scripts and AI agents:
//
//   Boaty.exe --presupport "C:\Minis" --out "C:\Minis\Supported" --thickness light --density 6 --orient
//
// Reads every STL, OBJ and PLY given (files or folders), adds Boaty's supports to each and saves
// "<name>-supported.stl". No window opens, and it runs alongside an open Boaty. Progress goes to
// standard output as one JSON object per line; a report.json with every result is written to the
// output folder. Exit code: 0 all done, 1 some models failed, 2 bad arguments.
//
// Nothing here uses Electron, so it can be tested with plain Node.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join, relative, resolve } from 'node:path'
import { BATCH_FORMATS, presupport, readModelPositions, type PresupportOptions } from '../src/engine/resin/presupport.ts'
import { SUPPORT_PRESETS, type SupportPreset, type SupportSettings } from '../src/engine/resin/supports.ts'
import { RAFT_TYPES, type RaftType } from '../src/engine/resin/rafts.ts'
import { RESIN_PRINTERS } from '../src/engine/resin/printers.ts'
import type { OrientGoal } from '../src/engine/resin/orient.ts'

export interface BatchArgs {
  inputs: string[]
  out: string | null
  recursive: boolean
  overwrite: boolean
  options: PresupportOptions
}

const GOALS: OrientGoal[] = ['balanced', 'supports', 'peel', 'surface', 'fast']
const STYLES: SupportSettings['style'][] = ['pins', 'tree', 'organic']
const MAX_BYTES = 512 * 1024 * 1024

export const BATCH_HELP = `Boaty batch pre-supporting

  Boaty.exe --presupport <file or folder> [more files or folders] [options]

Options
  --out <folder>          Where to save (default: a "Supported" folder beside the models)
  --recursive             Include models in subfolders (kept in the same layout)
  --overwrite             Replace files saved by an earlier run (default: skip them)
  --thickness <size>      ${Object.keys(SUPPORT_PRESETS).join(' | ')}
  --density <1-10>        How many supports; higher is closer together
  --lift <mm>             Gap under the model (0 = flat on the plate)
  --style <style>         ${STYLES.join(' | ')}
  --raft <type>           ${Object.keys(RAFT_TYPES).join(' | ')}
  --orient [goal]         Turn each model the best way up first: ${GOALS.join(' | ')} (default balanced)
  --no-islands            Skip the island check (faster, less safe)
  --printer <id>          Resin printer the prints must fit: ${RESIN_PRINTERS.map((p) => p.id).join(', ')}
  --settings <file.json>  Any support settings, as JSON (applied before the options above)

Progress is printed as JSON lines; report.json in the output folder has every result.
Exit code 0: all saved, 1: some failed, 2: bad arguments.`

/** The batch arguments, or null when this isn't a batch run. Throws a readable error for bad ones. */
export function presupportArgs(argv: string[]): BatchArgs | null {
  const at = argv.findIndex((a) => a === '--presupport' || a.startsWith('--presupport='))
  if (at < 0) return null
  const args: BatchArgs = { inputs: [], out: null, recursive: false, overwrite: false, options: {} }
  const o = args.options
  const first = argv[at]!
  if (first.includes('=')) args.inputs.push(first.slice(first.indexOf('=') + 1))
  const num = (flag: string, v: string | undefined, lo: number, hi: number) => {
    const n = Number(v)
    if (v === undefined || v.trim() === '' || !Number.isFinite(n) || n < lo || n > hi) throw new Error(`${flag} needs a number from ${lo} to ${hi}.`)
    return n
  }
  for (let i = at + 1; i < argv.length; i++) {
    const raw = argv[i]!
    const eq = raw.startsWith('--') ? raw.indexOf('=') : -1
    const flag = eq > 0 ? raw.slice(0, eq) : raw
    const inline = eq > 0 ? raw.slice(eq + 1) : undefined
    const value = () => {
      if (inline !== undefined) return inline
      const v = argv[i + 1]
      if (v === undefined || v.startsWith('--')) throw new Error(`${flag} needs a value.`)
      i++
      return v
    }
    switch (flag) {
      case '--out': args.out = value(); break
      case '--recursive': args.recursive = true; break
      case '--overwrite': args.overwrite = true; break
      case '--no-islands': o.islands = false; break
      case '--thickness': {
        const v = value()
        if (!(v in SUPPORT_PRESETS)) throw new Error(`--thickness is one of ${Object.keys(SUPPORT_PRESETS).join(', ')}.`)
        o.thickness = v as SupportPreset
        break
      }
      case '--density': o.density = Math.round(num(flag, value(), 1, 10)); break
      case '--lift': o.lift = num(flag, value(), 0, 30); break
      case '--layer-height': o.layerHeight = num(flag, value(), 0.01, 0.3); break
      case '--style': {
        const v = value() as SupportSettings['style']
        if (!STYLES.includes(v)) throw new Error(`--style is one of ${STYLES.join(', ')}.`)
        o.style = v
        break
      }
      case '--raft': {
        const v = value()
        if (!(v in RAFT_TYPES)) throw new Error(`--raft is one of ${Object.keys(RAFT_TYPES).join(', ')}.`)
        o.raftType = v as RaftType
        break
      }
      case '--orient': {
        const next = inline ?? argv[i + 1]
        if (next !== undefined && GOALS.includes(next as OrientGoal)) {
          o.orient = next as OrientGoal
          if (inline === undefined) i++
        } else if (inline !== undefined) throw new Error(`--orient is one of ${GOALS.join(', ')}.`)
        else o.orient = 'balanced'
        break
      }
      case '--printer': {
        const v = value()
        if (!RESIN_PRINTERS.some((p) => p.id === v)) throw new Error(`Unknown printer "${v}". Known: ${RESIN_PRINTERS.map((p) => p.id).join(', ')}.`)
        o.printerId = v
        break
      }
      case '--settings': {
        const file = value()
        let json: unknown
        try {
          json = JSON.parse(readFileSync(file, 'utf8'))
        } catch (err) {
          throw new Error(`Could not read --settings ${file}: ${(err as Error).message}`)
        }
        if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Error('--settings must hold a JSON object of support settings.')
        o.supports = json as Partial<SupportSettings>
        break
      }
      default:
        if (raw.startsWith('--')) {
          // Chromium and Electron add switches of their own; only ours are checked.
          continue
        }
        args.inputs.push(raw)
    }
  }
  if (!args.inputs.length) throw new Error('Give at least one model file or folder after --presupport.')
  return args
}

const isModel = (name: string) => (BATCH_FORMATS as readonly string[]).includes(extname(name).slice(1).toLowerCase())
const isOutput = (name: string) => /-supported\.stl$/i.test(name)

/** Model files to do, each with the folder its output path is taken relative to. */
export function collectModels(inputs: string[], recursive: boolean): { file: string; base: string }[] {
  const out: { file: string; base: string }[] = []
  const walk = (dir: string, base: string, deep: boolean) => {
    for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(dir, e.name)
      // Never walk back into output folders from an earlier run.
      if (e.isDirectory() && deep && e.name !== 'Supported') walk(full, base, deep)
      else if (e.isFile() && isModel(e.name) && !isOutput(e.name)) out.push({ file: full, base })
    }
  }
  for (const input of inputs) {
    const p = resolve(input)
    if (!existsSync(p)) throw new Error(`Not found: ${input}`)
    if (statSync(p).isDirectory()) walk(p, p, recursive)
    else if (isModel(p)) out.push({ file: p, base: dirname(p) })
    else throw new Error(`Not a model Boaty can batch (${BATCH_FORMATS.join(', ')}): ${input}`)
  }
  return out
}

export interface BatchItem {
  file: string
  output?: string
  status: 'saved' | 'skipped' | 'failed'
  error?: string
  supports?: number
  onModel?: number
  missed?: number
  islandFixes?: number
  lift?: number
  size?: { x: number; y: number; z: number }
  fits?: boolean
  oriented?: boolean
  seconds?: number
}

/** Runs the batch. `emit` gets each progress event (printed as JSON lines). Returns the exit code. */
export function runPresupportBatch(args: BatchArgs, emit: (event: Record<string, unknown>) => void): number {
  const models = collectModels(args.inputs, args.recursive)
  const firstInput = resolve(args.inputs[0]!)
  const defaultOut = join(existsSync(firstInput) && statSync(firstInput).isDirectory() ? firstInput : dirname(firstInput), 'Supported')
  const outDir = resolve(args.out ?? defaultOut)
  mkdirSync(outDir, { recursive: true })
  emit({ event: 'start', models: models.length, out: outDir })
  const items: BatchItem[] = []
  models.forEach(({ file, base }, index) => {
    const rel = relative(base, file)
    const output = join(outDir, dirname(rel), `${basename(rel, extname(rel))}-supported.stl`)
    const item: BatchItem = { file, output, status: 'failed' }
    const started = Date.now()
    try {
      if (existsSync(output) && !args.overwrite) {
        item.status = 'skipped'
        item.error = 'Already saved; pass --overwrite to redo it.'
      } else {
        if (statSync(file).size > MAX_BYTES) throw new Error('The model is too large (limit 512 MB).')
        emit({ event: 'model', index, file })
        const positions = readModelPositions(file, readFileSync(file))
        let last = 0
        const r = presupport(positions, args.options, (d) => {
          if (d - last >= 0.1) emit({ event: 'progress', index, done: Math.round((last = d) * 100) / 100 })
        })
        mkdirSync(dirname(output), { recursive: true })
        // Written whole, then put in place, so a stopped run never leaves half a file.
        const tmp = `${output}.partial`
        writeFileSync(tmp, r.stl)
        renameSync(tmp, output)
        Object.assign(item, { status: 'saved', supports: r.supports, onModel: r.onModel, missed: r.missed, islandFixes: r.islandFixes, lift: r.lift, size: r.size, fits: r.fits, oriented: !!r.turned })
      }
    } catch (err) {
      item.status = 'failed'
      item.error = (err as Error).message
    }
    item.seconds = Math.round((Date.now() - started) / 100) / 10
    items.push(item)
    emit({ event: 'done', index, ...item })
  })
  const summary = { saved: items.filter((i) => i.status === 'saved').length, skipped: items.filter((i) => i.status === 'skipped').length, failed: items.filter((i) => i.status === 'failed').length }
  writeFileSync(join(outDir, 'report.json'), JSON.stringify({ app: 'Boaty', out: outDir, options: args.options, ...summary, models: items }, null, 2))
  emit({ event: 'finished', ...summary, report: join(outDir, 'report.json') })
  return summary.failed ? 1 : 0
}

/** Entry point from main.ts: parses, runs and returns the exit code, never throws. */
export function presupportFromCommandLine(argv: string[], write: (line: string) => void): number | null {
  let args: BatchArgs | null
  try {
    args = presupportArgs(argv)
  } catch (err) {
    write(JSON.stringify({ event: 'error', error: (err as Error).message }))
    write(BATCH_HELP)
    return 2
  }
  if (!args) return null
  try {
    return runPresupportBatch(args, (e) => write(JSON.stringify(e)))
  } catch (err) {
    write(JSON.stringify({ event: 'error', error: (err as Error).message }))
    return 2
  }
}
