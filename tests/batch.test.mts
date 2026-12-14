// Run with: node tests/batch.test.mts
// Batch pre-supporting from the command line (Boaty.exe --presupport …), without Electron.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BoxGeometry, TorusGeometry } from 'three'
import { presupportArgs, presupportFromCommandLine } from '../electron/presupport-cli.ts'
import { stlPositions, writeStl } from '../src/engine/exporters/supportedStl.ts'
import { readModelPositions } from '../src/engine/resin/presupport.ts'

let passed = 0
function test(name: string, fn: () => void) {
  try {
    fn()
    passed++
    console.log(`ok  ${name}`)
  } catch (err) {
    console.error(`FAIL ${name}`)
    throw err
  }
}

const tri = (g: TorusGeometry | BoxGeometry) => new Float32Array(g.toNonIndexed().getAttribute('position').array)
const dir = mkdtempSync(join(tmpdir(), 'boaty-batch-'))
mkdirSync(join(dir, 'sub'))
writeFileSync(join(dir, 'ring.stl'), writeStl([tri(new TorusGeometry(8, 2.5, 12, 24))]))
writeFileSync(join(dir, 'sub', 'block.obj'), 'v 0 0 5\nv 10 0 5\nv 10 10 5\nv 0 10 5\nv 0 0 15\nv 10 0 15\nv 10 10 15\nv 0 10 15\nf 1 3 2\nf 1 4 3\nf 5 6 7\nf 5 7 8\nf 1 2 6\nf 1 6 5\nf 2 3 7\nf 2 7 6\nf 3 4 8\nf 3 8 7\nf 4 1 5\nf 4 5 8\n')
writeFileSync(join(dir, 'notes.txt'), 'not a model')
writeFileSync(join(dir, 'broken.stl'), new Uint8Array(10))

test('arguments: not a batch run without --presupport', () => {
  assert.equal(presupportArgs(['Boaty.exe', '--screenshot=x.png']), null)
})

test('arguments: options are read and checked', () => {
  const a = presupportArgs(['Boaty.exe', '--presupport', dir, '--out', 'o', '--thickness', 'light', '--density=7', '--lift', '4', '--orient', '--no-islands', '--style', 'tree', '--some-chromium-switch'])!
  assert.deepEqual(a.inputs, [dir])
  assert.equal(a.out, 'o')
  assert.deepEqual(a.options, { thickness: 'light', density: 7, lift: 4, orient: 'balanced', islands: false, style: 'tree' })
  assert.equal(presupportArgs(['x', '--presupport', dir, '--orient', 'peel'])!.options.orient, 'peel')
  assert.throws(() => presupportArgs(['x', '--presupport', dir, '--density', '11']), /density/)
  assert.throws(() => presupportArgs(['x', '--presupport', dir, '--thickness', 'huge']), /thickness/)
  assert.throws(() => presupportArgs(['x', '--presupport']), /at least one/)
})

test('OBJ files are read with their triangles', () => {
  assert.equal(readModelPositions('block.obj', readFileSync(join(dir, 'sub', 'block.obj'))).length, 12 * 9)
})

const lines: Record<string, unknown>[] = []
let code = -1
test('a folder is pre-supported, subfolders included, with a report', () => {
  code = presupportFromCommandLine(['Boaty.exe', '--presupport', dir, '--recursive', '--density', '4', '--no-islands'], (l) => lines.push(JSON.parse(l)))!
  const out = join(dir, 'Supported')
  assert.ok(existsSync(join(out, 'ring-supported.stl')))
  assert.ok(existsSync(join(out, 'sub', 'block-supported.stl')))
  const report = JSON.parse(readFileSync(join(out, 'report.json'), 'utf8'))
  assert.equal(report.saved, 2)
  assert.equal(report.failed, 1, 'the broken STL fails on its own')
  assert.equal(code, 1)
  const ring = report.models.find((m: { file: string }) => m.file.endsWith('ring.stl'))
  assert.ok(ring.supports > 0 && ring.fits)
  // The saved file stands on the plate and has more than the model in it.
  const p = stlPositions(readFileSync(join(out, 'ring-supported.stl')))
  let minZ = Infinity
  for (let i = 2; i < p.length; i += 3) minZ = Math.min(minZ, p[i]!)
  assert.ok(Math.abs(minZ) < 1e-3)
  assert.ok(p.length > 12 * 24 * 2 * 9)
  assert.deepEqual(lines.map((l) => l.event).filter((e) => e === 'start' || e === 'finished'), ['start', 'finished'])
})

test('a second run skips what is saved, and never reads its own output', () => {
  const again: Record<string, unknown>[] = []
  presupportFromCommandLine(['Boaty.exe', '--presupport', dir, '--recursive', '--no-islands'], (l) => again.push(JSON.parse(l)))
  const done = again.filter((l) => l.event === 'done')
  assert.equal(done.length, 3)
  assert.equal(done.filter((d) => d.status === 'skipped').length, 2)
})

test('bad arguments exit with 2 and the help', () => {
  const out: string[] = []
  assert.equal(presupportFromCommandLine(['x', '--presupport', join(dir, 'nope')], (l) => out.push(l)), 2)
  assert.match(out[0]!, /Not found/)
})

test('orient and island check run on a real model', () => {
  const out: Record<string, unknown>[] = []
  presupportFromCommandLine(['x', '--presupport', join(dir, 'ring.stl'), '--out', join(dir, 'o2'), '--orient', 'supports'], (l) => out.push(JSON.parse(l)))
  const d = out.find((l) => l.event === 'done')!
  assert.equal(d.status, 'saved', String(d.error))
  assert.equal(d.oriented, true)
})

rmSync(dir, { recursive: true, force: true })
console.log(`\n${passed} batch tests passed`)
