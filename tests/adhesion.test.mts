import assert from 'node:assert/strict'
import { ADHESION_GROUPS, ADHESION_KEYS, ADHESION_PRESETS, adhesionSettings, brimWidthFix, suggestAdhesion, withAdhesion } from '../electron/slicing/adhesion.ts'
import { CLEANUP_KEYS } from '../electron/slicing/quality.ts'
import { EXTRA_BLOCKED, EXTRA_KEY, overrideKeys } from '../electron/slicing/presets.ts'

let n = 0
function test(name: string, fn: () => void) {
  fn()
  n++
  console.log(`ok  ${name}`)
}

test('every adhesion setting is a key the engine takes, offered once, apart from quality', () => {
  assert.equal(new Set(ADHESION_KEYS).size, ADHESION_KEYS.length)
  for (const k of ADHESION_KEYS) {
    assert.ok(EXTRA_KEY.test(k) && !EXTRA_BLOCKED.has(k), k)
    assert.ok(!CLEANUP_KEYS.includes(k), `${k} is not also a quality setting`)
  }
  for (const g of ADHESION_GROUPS) for (const f of g.fields) if (f.type === 'sel') assert.ok(f.opts && f.opts.length >= 2, f.key)
})

test('presets set only adhesion keys', () => {
  for (const { id } of ADHESION_PRESETS) for (const k of Object.keys(adhesionSettings(id, { material: 'ABS' }).extra)) assert.ok(ADHESION_KEYS.includes(k), `${id}: ${k}`)
})

test('each preset reaches the engine as a real brim, ears or raft', () => {
  const p = (id: Parameters<typeof withAdhesion>[1], material?: string) => overrideKeys('process', withAdhesion({}, id, { material, firstLayerSpeed: 30 }))
  assert.deepEqual([p('ears').brim_type, p('ears').brim_width, p('ears').brim_ears_max_angle], ['brim_ears', '6', '125'])
  assert.deepEqual([p('brim').brim_type, p('brim').brim_width, p('brim').brim_object_gap], ['outer_only', '5', '0.1'])
  const strong = p('strong')
  assert.deepEqual([strong.brim_type, strong.brim_width, strong.brim_object_gap, strong.initial_layer_speed, strong.initial_layer_line_width], ['outer_only', '10', '0', '18', '120%'])
  assert.equal(strong.draft_shield, undefined, 'PLA gets no draft shield')
  assert.equal(p('strong', 'ABS').draft_shield, 'enabled')
  assert.deepEqual([p('raft').raft_layers, p('raft').brim_type], ['3', 'no_brim'])
  assert.equal(p('raft').adhesion, undefined, 'the preset label never reaches the engine')
})

test('switching presets clears the last one and keeps unrelated settings', () => {
  const start = { infill: 15, extra: { seam_position: 'back' } }
  const strong = withAdhesion(start, 'strong', { material: 'ASA' })
  assert.equal(strong.skirt, 'shield')
  const ears = withAdhesion(strong, 'ears')
  assert.equal(ears.skirt, undefined)
  assert.equal(ears.speedFirstLayer, undefined)
  assert.equal(ears.extra?.close_fan_the_first_x_layers, undefined)
  assert.equal(ears.brimType, 'ears')
  assert.deepEqual(withAdhesion(ears, 'standard'), start)
})

test('a chosen brim is never 0 mm wide', () => {
  const zero = { brim_type: 'outer_only', brim_width: '0' }
  assert.equal(brimWidthFix({ brimType: 'outer' }, zero).brimWidth, 5)
  assert.equal(brimWidthFix({ brimType: 'ears' }, zero).brimWidth, 6)
  assert.equal(brimWidthFix({}, zero).brimWidth, 5, 'the preset’s own brim with no width')
  assert.equal(brimWidthFix({ brimType: 'outer' }, { brim_width: '3' }).brimWidth, undefined, 'the preset’s own width stays')
  assert.equal(brimWidthFix({ brimType: 'outer', brimWidth: 8 }, zero).brimWidth, 8)
  assert.equal(brimWidthFix({ brimType: 'none' }, zero).brimWidth, undefined)
  assert.equal(brimWidthFix({ brimType: 'auto' }, zero).brimWidth, undefined, 'auto picks its own width')
  assert.equal(brimWidthFix({}, { brim_type: 'no_brim', brim_width: '0' }).brimWidth, undefined)
})

test('suggestions follow the plastic and the part’s shape', () => {
  assert.equal(suggestAdhesion('ABS', { x: 20, y: 20, z: 10 })?.id, 'strong')
  assert.equal(suggestAdhesion('PLA', { x: 15, y: 15, z: 80 })?.id, 'brim')
  assert.equal(suggestAdhesion('PLA', { x: 180, y: 40, z: 10 })?.id, 'ears')
  assert.equal(suggestAdhesion('PETG', { x: 90, y: 60, z: 10 })?.id, 'ears')
  assert.equal(suggestAdhesion('PLA', { x: 30, y: 30, z: 20 }), null)
  assert.equal(suggestAdhesion(undefined, undefined), null)
})

console.log(`${n} adhesion tests passed`)
