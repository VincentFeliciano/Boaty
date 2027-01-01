import assert from 'node:assert/strict'
import { BoxGeometry, ConeGeometry, TorusKnotGeometry, type BufferGeometry } from 'three'
import { Clearance, reach } from '../src/engine/resin/clear.ts'
import { BloodClearance } from '../src/engine/resin/geo.ts'
import { DEFAULT_SUPPORTS, generateSupports, SUPPORT_PRESETS, type SupportSettings } from '../src/engine/resin/supports.ts'
import { generateSupports as fast } from '../src/engine/resin/supportsFast.ts'

const geo = (g: BufferGeometry, at: [number, number, number]) => new Float32Array(g.toNonIndexed().translate(...at).getAttribute('position').array)
const concat = (...a: Float32Array[]) => new Float32Array(a.flatMap((x) => [...x]))
type V = { x: number; y: number; z: number }

/** Where edges of `sup` go through triangles of `model`. */
function through(model: Float32Array, sup: Float32Array): V[] {
  const out: V[] = []
  for (let s = 0; s < sup.length; s += 9)
    for (let e = 0; e < 3; e++) {
      const i = s + e * 3, j = s + ((e + 1) % 3) * 3
      const d = [sup[j]! - sup[i]!, sup[j + 1]! - sup[i + 1]!, sup[j + 2]! - sup[i + 2]!]
      for (let t = 0; t < model.length; t += 9) {
        const u = [0, 1, 2].map((k) => model[t + 3 + k]! - model[t + k]!), v = [0, 1, 2].map((k) => model[t + 6 + k]! - model[t + k]!)
        const p = [d[1]! * v[2]! - d[2]! * v[1]!, d[2]! * v[0]! - d[0]! * v[2]!, d[0]! * v[1]! - d[1]! * v[0]!]
        const det = u[0]! * p[0]! + u[1]! * p[1]! + u[2]! * p[2]!
        if (Math.abs(det) < 1e-9) continue
        const w = [0, 1, 2].map((k) => sup[i + k]! - model[t + k]!)
        const a = (w[0]! * p[0]! + w[1]! * p[1]! + w[2]! * p[2]!) / det
        const q = [w[1]! * u[2]! - w[2]! * u[1]!, w[2]! * u[0]! - w[0]! * u[2]!, w[0]! * u[1]! - w[1]! * u[0]!]
        const b = (d[0]! * q[0]! + d[1]! * q[1]! + d[2]! * q[2]!) / det
        const k = (v[0]! * q[0]! + v[1]! * q[1]! + v[2]! * q[2]!) / det
        if (a >= 0 && b >= 0 && a + b <= 1 && k >= 0 && k <= 1) out.push({ x: sup[i]! + d[0]! * k, y: sup[i + 1]! + d[1]! * k, z: sup[i + 2]! + d[2]! * k })
      }
    }
  return out
}
function strays(model: Float32Array, set: Partial<SupportSettings>, make = generateSupports) {
  const g = make(model, { ...DEFAULT_SUPPORTS, enabled: true, autoIslands: false, ...set })
  const raised = g.positions.slice(0, model.length)
  let z0 = Infinity
  for (let i = 2; i < model.length; i += 3) z0 = Math.min(z0, model[i]!)
  const tips: V[] = []
  for (let i = 0; i < g.spots.length; i += 4) tips.push({ x: g.spots[i]!, y: g.spots[i + 1]!, z: g.spots[i + 2]! - z0 + g.lift })
  for (let i = 0; i < g.feet.length; i += 3) tips.push({ x: g.feet[i]!, y: g.feet[i + 1]!, z: g.feet[i + 2]! })
  const bad = through(raised, g.supports).filter((h) => !tips.some((t) => Math.hypot(t.x - h.x, t.y - h.y, t.z - h.z) < 1.2))
  return { g, bad }
}

// A body with a cape hanging under it: a sheet thinner than any sample step, tilted across the way down.
const cape = (thick: number) => {
  const sheet = new BoxGeometry(26, 20, thick)
  sheet.rotateY(0.9)
  return concat(geo(new BoxGeometry(24, 16, 6), [0, 0, 33]), geo(sheet, [0, 0, 18]))
}
for (const [name, set] of Object.entries({ pins: {}, 'dense pins': { spacing: 2 }, 'thick pins': { tip: 0.8, shaft: 1.6 }, tree: { style: 'tree' }, web: { style: 'organic' }, woven: { style: 'organic', pattern: 'woven' }, 'no lean': { avoid: false }, 'plate only': { onModel: false } } as Record<string, Partial<SupportSettings>>)) {
  for (const thick of [0.25, 1.5]) {
    const { g, bad } = strays(cape(thick), set)
    assert.ok(g.count > 3, `${name}: ${g.count} supports`)
    assert.equal(bad.length, 0, `${name}, ${thick} mm: ${bad.length} places where a support goes through the cape, e.g. ${JSON.stringify(bad[0])}`)
  }
  console.log(`ok ${name}: only tips touch the model`)
}
{
  const a = strays(cape(0.4), {}).g, b = strays(cape(0.4), {}, fast).g
  assert.deepEqual([a.count, a.moved, a.cut], [b.count, b.moved, b.cut])
  assert.deepEqual(a.supports, b.supports)
  console.log('ok both engines clear them the same way')
}
{
  // A lid right over a closed floor: no way to the plate, and nowhere to stand.
  const shut = concat(geo(new BoxGeometry(20, 20, 2), [0, 0, 1]), geo(new BoxGeometry(20, 20, 4), [0, 0, 4.3]))
  const { g, bad } = strays(shut, {})
  assert.equal(bad.length, 0)
  assert.equal(g.spots.filter((_, i) => i % 4 === 2).filter((z) => z > 1).length, 0)
  console.log('ok a support with no clear way is taken out')
}
{
  const c = new Clearance(geo(new BoxGeometry(10, 10, 10), [0, 0, 0]))
  const at = (x: number): [V, number, V, number] => [{ x, y: 0, z: -20 }, 0.5, { x, y: 0, z: 20 }, 0.5]
  assert.equal(c.touches(...at(5.55)), true)
  assert.equal(c.touches(...at(5.65)), false)
  assert.equal(c.touches(...at(0)), true)
  assert.ok(Math.abs(reach(c, { x: 1, y: 1, z: 12 }, { x: 0, y: 0, z: -1 }, 20)! - 7) < 0.02)
  console.log('ok distances to the model are exact')
}
{
  // Thick supports on a steep face sit close along it near their tip: that is the tip, no reason to drop them.
  const cone = new ConeGeometry(25, 50, 48)
  cone.rotateX(-Math.PI / 2)
  for (const preset of ['light', 'medium', 'heavy'] as const) {
    const { g, bad } = strays(geo(cone, [0, 0, 25]), SUPPORT_PRESETS[preset])
    assert.equal(g.cut, 0, `${preset}: ${g.cut} supports dropped from a steep cone`)
    assert.equal(bad.length, 0)
  }
  console.log('ok a steep face keeps all its supports')
}
{
  // The Blood engine measures the same, near, inside and outside the model.
  const knot = geo(new TorusKnotGeometry(12, 3.5, 160, 24), [3, -2, 20])
  knot.set([NaN, 1, 2], 90)
  const js = new Clearance(knot), blood = new BloodClearance(knot)
  let seed = 7, hit = 0
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let i = 0; i < 20000; i++) {
    const a = { x: rnd() * 50 - 22, y: rnd() * 50 - 27, z: rnd() * 50 - 5 }, l = rnd() * 12
    const b = { x: a.x + (rnd() - 0.5) * l, y: a.y + (rnd() - 0.5) * l, z: a.z + (rnd() - 0.5) * l }
    const ra = rnd(), rb = rnd() < 0.5 ? ra : rnd(), air = rnd() * 0.3
    const want = js.touches(a, ra, b, rb, air)
    hit += +want
    assert.equal(blood.touches(a, ra, b, rb, air), want)
  }
  assert.ok(hit > 1000 && hit < 18000, `${hit}`)
  console.log(`ok Blood measures the same: 20000 bars, ${hit} touching`)
}
