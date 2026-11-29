import assert from 'node:assert/strict'
import { CLEANUP_GROUPS, CLEANUP_KEYS, qualitySettings, withQuality } from '../electron/slicing/quality.ts'
import { EXTRA_BLOCKED, EXTRA_KEY, overrideKeys } from '../electron/slicing/presets.ts'

let n = 0
function test(name: string, fn: () => void) {
  fn()
  n++
  console.log(`ok  ${name}`)
}

test('every clean-up setting is a key the engine takes, offered once', () => {
  assert.equal(new Set(CLEANUP_KEYS).size, CLEANUP_KEYS.length)
  for (const k of CLEANUP_KEYS) assert.ok(EXTRA_KEY.test(k) && !EXTRA_BLOCKED.has(k), k)
  for (const g of CLEANUP_GROUPS) for (const f of g.fields) if (f.type === 'sel') assert.ok(f.opts && f.opts.length >= 2, f.key)
})

test('presets set only clean-up keys, with values from their own choices', () => {
  for (const id of ['fine', 'ultra'] as const) {
    const q = qualitySettings(id)
    for (const [k, v] of Object.entries(q.extra)) {
      assert.ok(CLEANUP_KEYS.includes(k), `${id}: ${k} is a clean-up key`)
      const f = CLEANUP_GROUPS.flatMap((g) => g.fields).find((x) => x.key === k)!
      if (f.type === 'sel') assert.ok(f.opts!.some(([o]) => o === v), `${id}: ${k}=${v} is one of its choices`)
      if (f.type === 'bool') assert.ok(v === '0' || v === '1', `${id}: ${k}`)
    }
  }
})

test('layer heights follow the nozzle and stay inside the printer’s limits', () => {
  assert.equal(qualitySettings('draft', { nozzle: 0.4 }).overrides.layerHeight, 0.28)
  assert.equal(qualitySettings('fine', { nozzle: 0.4 }).overrides.layerHeight, 0.12)
  assert.equal(qualitySettings('ultra', { nozzle: 0.4 }).overrides.layerHeight, 0.08)
  assert.equal(qualitySettings('fine', { nozzle: 0.6 }).overrides.layerHeight, 0.18)
  // The Flashforge Artemis allows 0.12–0.32 mm.
  const artemis = { nozzle: 0.4, minLayer: 0.12, maxLayer: 0.32 }
  assert.equal(qualitySettings('ultra', artemis).overrides.layerHeight, 0.12)
  assert.deepEqual(qualitySettings('ultra', artemis).adaptive, { min: 0.12, max: 0.16, quality: 0.9 })
  assert.equal(qualitySettings('draft', { nozzle: 0.4, maxLayer: 0.24 }).overrides.layerHeight, 0.24)
})

test('outer walls slow down from the preset’s own speed, never to a crawl', () => {
  const f = qualitySettings('fine', { outerWallSpeed: 200, outerWallAccel: 5000 }).overrides
  assert.equal(f.speedOuterWall, 120)
  assert.equal(f.accelOuterWall, 2500)
  const u = qualitySettings('ultra', { outerWallSpeed: 25, outerWallAccel: 300 }).overrides
  assert.equal(u.speedOuterWall, 15)
  assert.equal(u.accelOuterWall, 200)
  assert.equal(qualitySettings('fine').overrides.speedOuterWall, 40, 'without the preset: a safe value')
})

test('switching presets never leaves a mix, and keeps unrelated settings', () => {
  const start = { infill: 20, extra: { sparse_infill_pattern: 'gyroid', seam_position: 'random' } }
  const ultra = withQuality(start, 'ultra', { nozzle: 0.4 })
  assert.equal(ultra.overrides.quality, 'ultra')
  assert.equal(ultra.overrides.extra?.ironing_type, 'top')
  assert.equal(ultra.overrides.extra?.seam_position, 'aligned')
  assert.ok(ultra.adaptive)
  const draft = withQuality(ultra.overrides, 'draft', { nozzle: 0.4 })
  assert.equal(draft.overrides.layerHeight, 0.28)
  assert.equal(draft.overrides.speedOuterWall, undefined)
  assert.equal(draft.overrides.speedSmallPerimeter, undefined)
  assert.equal(draft.overrides.extra?.ironing_type, undefined)
  assert.equal(draft.overrides.infill, 20)
  assert.equal(draft.overrides.extra?.sparse_infill_pattern, 'gyroid')
  assert.equal(draft.adaptive, undefined)
  const std = withQuality(draft.overrides, 'standard')
  assert.deepEqual(std.overrides, { infill: 20, extra: { sparse_infill_pattern: 'gyroid' } })
})

test('the engine gets the preset’s settings', () => {
  const { overrides } = withQuality({}, 'fine', { nozzle: 0.4, outerWallSpeed: 200 })
  const process = overrideKeys('process', overrides)
  assert.equal(process.layer_height, '0.12')
  assert.equal(process.seam_slope_type, 'external')
  assert.equal(process.wall_sequence, 'inner-outer-inner wall')
  assert.equal(process.ironing_type, 'topmost')
  assert.equal(process.outer_wall_speed, '120')
  assert.equal(process.quality, undefined, 'the preset label never reaches the engine')
})

console.log(`${n} quality tests passed`)
