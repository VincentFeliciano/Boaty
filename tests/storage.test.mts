// Run with: node tests/storage.test.mts
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { moveInto, readPointer, repointJson, writePointer } from '../electron/storage-move.ts'

let passed = 0
function test(name: string, fn: () => void) {
  fn()
  passed++
  console.log(`ok  ${name}`)
}

const base = mkdtempSync(join(tmpdir(), 'boaty-storage-'))
try {
  test('moveInto moves everything, merges, never overwrites, removes the source', () => {
    const from = join(base, 'old'), to = join(base, 'new')
    mkdirSync(join(from, 'Models', 'a'), { recursive: true })
    writeFileSync(join(from, 'Models', 'a', 'x.stl'), 'old x')
    writeFileSync(join(from, 'settings.json'), 'old settings')
    mkdirSync(join(to), { recursive: true })
    writeFileSync(join(to, 'settings.json'), 'already here')
    assert.deepEqual(moveInto(from, to), { ok: true })
    assert.equal(readFileSync(join(to, 'Models', 'a', 'x.stl'), 'utf8'), 'old x')
    assert.equal(readFileSync(join(to, 'settings.json'), 'utf8'), 'already here')
    assert.equal(existsSync(from), false)
  })

  test('moveInto leaves skipped names behind (and the folder with them)', () => {
    const from = join(base, 'old2'), to = join(base, 'new2')
    mkdirSync(join(from, 'App data'), { recursive: true })
    writeFileSync(join(from, 'storage.json'), '{}')
    writeFileSync(join(from, 'keep.txt'), 'k')
    assert.equal(moveInto(from, to, ['app data', 'storage.json']).ok, true)
    assert.equal(existsSync(join(from, 'App data')), true)
    assert.equal(existsSync(join(from, 'storage.json')), true)
    assert.equal(existsSync(join(from, 'keep.txt')), false)
    assert.equal(existsSync(join(to, 'keep.txt')), true)
    assert.equal(existsSync(join(to, 'App data')), false)
  })

  test('moveInto with a missing source does nothing', () => {
    assert.deepEqual(moveInto(join(base, 'nope'), join(base, 'nope2')), { ok: true })
    assert.equal(existsSync(join(base, 'nope2')), false)
  })

  test('repointJson rewrites saved paths in JSON files only', () => {
    const dir = join(base, 'json')
    mkdirSync(dir)
    const oldRoot = 'C:\\Users\\me\\Documents\\Boaty'
    const data = { file: `${oldRoot}\\Models\\cat.stl`, other: `${oldRoot} Models\\x`, fwd: 'C:/Users/me/Documents/Boaty/Exports' }
    writeFileSync(join(dir, 'library.json'), JSON.stringify(data))
    writeFileSync(join(dir, 'notes.txt'), oldRoot)
    repointJson(dir, [[oldRoot, 'F:\\Boaty']])
    const out = JSON.parse(readFileSync(join(dir, 'library.json'), 'utf8'))
    assert.equal(out.file, 'F:\\Boaty\\Models\\cat.stl')
    assert.equal(out.other, data.other)
    assert.equal(out.fwd, 'F:/Boaty/Exports')
    assert.equal(readFileSync(join(dir, 'notes.txt'), 'utf8'), oldRoot)
  })

  test('pointer round-trips and falls back when missing or broken', () => {
    const file = join(base, 'ptr', 'storage.json')
    assert.deepEqual(readPointer(file, 'F:\\Boaty'), { root: 'F:\\Boaty', moved: false })
    writePointer(file, { root: 'G:\\Stuff', moved: true, previous: 'F:\\Boaty' })
    assert.deepEqual(readPointer(file, 'F:\\Boaty'), { root: 'G:\\Stuff', moved: true, previous: 'F:\\Boaty' })
    writeFileSync(file, 'not json')
    assert.deepEqual(readPointer(file, 'F:\\Boaty'), { root: 'F:\\Boaty', moved: false })
  })
} finally {
  rmSync(base, { recursive: true, force: true })
}
console.log(`${passed} storage tests passed`)
