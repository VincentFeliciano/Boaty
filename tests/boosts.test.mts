// Run with: node tests/boosts.test.mts
// One-click boosts: extra adhesion and extra support.
import assert from 'node:assert/strict'
import { TorusKnotGeometry } from 'three'
import { boostChange } from '../src/engine/resin/boosts.ts'
import { DEFAULT_RESIN } from '../src/engine/resin/printers.ts'
import { DEFAULT_SUPPORTS, generateSupports } from '../src/engine/resin/supports.ts'

const sup = { ...DEFAULT_SUPPORTS, enabled: true }

const a = boostChange('adhesion', DEFAULT_RESIN, sup)
assert.equal(a.settings.bottomLayers, 8)
assert.equal(a.settings.bottomExposure, 38)
assert.equal(a.settings.transitionLayers, 4)
assert.ok(a.settings.bottomLiftSpeed! < DEFAULT_RESIN.bottomLiftSpeed)
assert.ok(a.supports.raft! > sup.raft && a.supports.raftMargin! > sup.raftMargin)
// Already strong: stays inside the limits, and nothing that wouldn't move is listed.
const strong = boostChange('adhesion', { ...DEFAULT_RESIN, bottomLayers: 14, bottomExposure: 190, transitionLayers: 6 }, sup)
assert.equal(strong.settings.bottomLayers, 15)
assert.equal(strong.settings.bottomExposure, 200)
assert.equal('transitionLayers' in strong.settings, false)

const b = boostChange('support', DEFAULT_RESIN, sup)
assert.deepEqual(b.settings, {})
assert.equal(b.supports.spacing, 2.6)
assert.equal('tip' in b.supports, false, 'size stays with the thickness')
assert.equal(b.supports.angle, 55)
assert.equal('brace' in b.supports, false, 'braces were on already')

const knot = (() => {
  const g = new TorusKnotGeometry(12, 3.5, 120, 16).toNonIndexed()
  g.rotateX(0.6)
  return g.getAttribute('position').array as Float32Array
})()
const before = generateSupports(knot, sup)
const after = generateSupports(knot, { ...sup, ...b.supports })
console.log(`extra support: ${before.count} → ${after.count} supports, worst tip load ${before.load.toFixed(2)} → ${after.load.toFixed(2)}`)
assert.ok(after.count > before.count * 1.2)
assert.ok(after.load <= before.load)
console.log('ok  boosts')
