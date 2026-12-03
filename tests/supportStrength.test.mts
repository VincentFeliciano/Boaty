// Run with: node tests/supportStrength.test.mts
// Every support style must hold the print, keep out of the model, and (trees) branch like trees.
import assert from 'node:assert/strict'
import { SphereGeometry, TorusKnotGeometry, type BufferGeometry } from 'three'
import { DEFAULT_SUPPORTS, generateSupports, SUPPORT_PRESETS } from '../src/engine/resin/supports.ts'
import { PEEL, SAFETY, sections, TIP_STRENGTH } from '../src/engine/resin/loads.ts'

const g = (x: BufferGeometry, rx = 0) => (rx ? x.rotateX(rx) : x).toNonIndexed().getAttribute('position').array as Float32Array
const models: [string, Float32Array][] = [
  ['ball', g(new SphereGeometry(12, 48, 32))],
  ['knot', g(new TorusKnotGeometry(12, 3.5, 120, 16), 0.6)],
]
const styles = { pins: { style: 'pins' }, tree: { style: 'tree' }, web: { style: 'organic', pattern: 'web' }, slime: { style: 'organic', pattern: 'slime' }, woven: { style: 'organic', pattern: 'woven' } } as const

/** Inside a closed mesh: crossings straight up, a hair off any corner. */
const insideOf = (p: Float32Array) => (x: number, y: number, z: number) => {
  x += 3.7e-4
  y += 2.3e-4
  let c = 0
  for (let o = 0; o < p.length; o += 9) {
    const ax = p[o]! - x, ay = p[o + 1]! - y, bx = p[o + 3]! - x, by = p[o + 4]! - y, cx = p[o + 6]! - x, cy = p[o + 7]! - y
    const d1 = ax * by - ay * bx, d2 = bx * cy - by * cx, d3 = cx * ay - cy * ax
    if ((d1 > 0 && d2 > 0 && d3 > 0) || (d1 < 0 && d2 < 0 && d3 < 0)) if ((p[o + 8]! * d1 + p[o + 2]! * d2 + p[o + 5]! * d3) / (d1 + d2 + d3) > z) c++
  }
  return c % 2 === 1
}

for (const [mn, m] of models) {
  let minZ = Infinity
  for (let i = 2; i < m.length; i += 3) minZ = Math.min(minZ, m[i]!)
  for (const [sn, so] of Object.entries(styles)) {
    const s = { ...DEFAULT_SUPPORTS, enabled: true, lift: 15, ...so }
    const r = generateSupports(m, s)
    const lifted = m.map((v, i) => (i % 3 === 2 ? v - minZ + r.lift : v))
    // The hardest-pulled tip holds at least twice its pull.
    assert.ok(r.load > 0 && 1 / r.load >= SAFETY, `${mn} ${sn}: tip holds ${(1 / r.load).toFixed(2)}×`)
    // Below the model, everything passes through the supports: enough of them at every height.
    const F = Math.max(...sections(lifted).map((x) => x.area * PEEL + x.weight))
    let worst = Infinity
    for (const x of sections(r.supports)) if (x.z > s.raft + 0.4 && x.z < r.lift - 0.3) worst = Math.min(worst, (x.area * TIP_STRENGTH) / (F * SAFETY))
    assert.ok(worst >= 1, `${mn} ${sn}: weakest height carries ${worst.toFixed(2)}× the pull`)
    console.log(`ok  ${mn} ${sn}: ${r.count} tips, tip ${(1 / r.load).toFixed(1)}×, weakest height ${worst.toFixed(1)}×`)
  }
}

// Web and slime, extra heavy: no strand inside the model, only tips go in.
for (const pattern of ['web', 'slime'] as const) {
  const [, m] = models[1]!
  let minZ = Infinity
  for (let i = 2; i < m.length; i += 3) minZ = Math.min(minZ, m[i]!)
  const r = generateSupports(m, { ...DEFAULT_SUPPORTS, enabled: true, style: 'organic', pattern, ...SUPPORT_PRESETS.extra })
  const inside = insideOf(m.map((v, i) => (i % 3 === 2 ? v - minZ + r.lift : v)))
  const tips: number[][] = []
  for (let i = 0; i < r.spots.length; i += 4) tips.push([r.spots[i]!, r.spots[i + 1]!, r.spots[i + 2]! - minZ + r.lift])
  let bad = 0
  for (let i = 0; i < r.supports.length; i += 9) {
    const x = r.supports[i]!, y = r.supports[i + 1]!, z = r.supports[i + 2]!
    if (z > r.lift && inside(x, y, z) && !tips.some((t) => Math.hypot(t[0]! - x, t[1]! - y, t[2]! - z) < 3)) bad++
  }
  assert.equal(bad, 0, `${pattern}: ${bad} points of the supports inside the model`)
  console.log(`ok  ${pattern} extra heavy keeps out of the model`)
}

// Trees branch: with room under the model they come out as trees, not the same shape as pins.
{
  const r = generateSupports(models[1]![1], { ...DEFAULT_SUPPORTS, enabled: true, lift: 15, style: 'tree' })
  const pins = generateSupports(models[1]![1], { ...DEFAULT_SUPPORTS, enabled: true, lift: 15, style: 'pins' })
  assert.notEqual(r.supports.length, pins.supports.length)
  console.log('ok  trees grow')
}
