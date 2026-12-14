// Run with: node tests/supportedStl.test.mts
// Pre-supported STL: the model raised onto its supports, saved as one binary STL.
import assert from 'node:assert/strict'
import { TorusGeometry } from 'three'
import { DEFAULT_SUPPORTS, generateSupports } from '../src/engine/resin/supports.ts'
import { stlPositions, supportedStl, writeStl } from '../src/engine/exporters/supportedStl.ts'
import { renameStoredKeys } from '../src/app/storageRename.ts'
import { withBoatyKeys } from '../electron/slicing/presets.ts'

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

// A torus lying flat, partly below the plate, as it might sit in the workspace.
const g = new TorusGeometry(10, 3, 16, 32).toNonIndexed()
g.translate(5, -4, 1)
const model = new Float32Array(g.getAttribute('position').array)
const modelStl = writeStl([model])

test('binary STL round-trips triangle positions', () => {
  const back = stlPositions(modelStl)
  assert.equal(back.length, model.length)
  for (let i = 0; i < model.length; i++) assert.equal(back[i], model[i])
  assert.equal(modelStl.byteLength, 84 + (model.length / 9) * 50)
})

test('the pre-supported STL is exactly the model and supports the slicer prints', () => {
  const gen = generateSupports(model, { ...DEFAULT_SUPPORTS, enabled: true, lift: 5 })
  assert.ok(gen.count > 0, 'the torus needs supports')
  const out = supportedStl(modelStl, gen.supports, gen.lift)
  const tri = stlPositions(out)
  // Same triangles, in the same place, as the generator's own model-plus-supports.
  assert.equal(tri.length, gen.positions.length)
  for (let i = 0; i < tri.length; i++) assert.ok(Math.abs(tri[i]! - gen.positions[i]!) < 1e-4, `vertex value ${i}`)
  // The model's lowest point sits at the lift; the raft sits on the plate.
  let modelMin = Infinity, allMin = Infinity
  for (let i = 2; i < model.length; i += 3) modelMin = Math.min(modelMin, tri[i]!)
  for (let i = 2; i < tri.length; i += 3) allMin = Math.min(allMin, tri[i]!)
  assert.ok(Math.abs(modelMin - 5) < 1e-4)
  assert.ok(Math.abs(allMin) < 1e-3, `raft on the plate, lowest z ${allMin}`)
})

test('face normals are unit length and the header names Boaty', () => {
  const out = supportedStl(modelStl, new Float32Array(0), 3)
  const v = new DataView(out.buffer, out.byteOffset, out.byteLength)
  for (let t = 0; t < 20; t++) {
    const o = 84 + t * 50
    assert.ok(Math.abs(Math.hypot(v.getFloat32(o, true), v.getFloat32(o + 4, true), v.getFloat32(o + 8, true)) - 1) < 1e-4)
  }
  assert.match(new TextDecoder().decode(out.subarray(0, 80)), /^Boaty/)
})

test('an empty model is refused', () => {
  assert.throws(() => supportedStl(new Uint8Array(84), new Float32Array(9), 5))
})

test('settings saved under birdy. move to boaty. without overwriting newer ones', () => {
  const m = new Map<string, string>([['birdy.accent', 'pink'], ['birdy.bed', '{"x":1}'], ['boaty.bed', '{"x":2}'], ['other', 'x']])
  const store = {
    get length() { return m.size },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
  } as Storage
  renameStoredKeys(store)
  assert.equal(m.get('boaty.accent'), 'pink')
  assert.equal(m.get('boaty.bed'), '{"x":2}')
  assert.equal(m.get('other'), 'x')
  assert.ok(![...m.keys()].some((k) => k.startsWith('birdy.')))
})

test('printer presets saved with birdy_ notes read as boaty_ ones', () => {
  const j = withBoatyKeys({ name: 'Mine', birdy_vendor: 'Old', birdy_max_bed: 90, boaty_custom: true, birdy_custom: false })
  assert.deepEqual(j, { name: 'Mine', boaty_vendor: 'Old', boaty_max_bed: 90, boaty_custom: true })
})

console.log(`\n${passed} supported-STL tests passed`)
