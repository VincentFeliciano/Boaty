// Hollowing, drain holes, size and Z compensation and blur: Blood gives exactly what the original does.
import assert from 'node:assert/strict'
import { BoxGeometry, TorusKnotGeometry, SphereGeometry, type BufferGeometry } from 'three'
import { bloodInsideMesh, bloodLowSpots, bloodPiercer } from '../src/engine/resin/geo.ts'
import { insideMesh, lowSpots } from '../src/engine/resin/inside.ts'
import { DEFAULT_RESIN, RESIN_PRINTERS } from '../src/engine/resin/printers.ts'
import { sliceResin, type HollowSettings } from '../src/engine/resin/slice.ts'
import { planVents } from '../src/engine/resin/vents.ts'

const geo = (g: BufferGeometry, x = 0, y = 0, z = 0) => [...g.toNonIndexed().translate(x, y, z).getAttribute('position').array]
const models: Record<string, Float32Array> = {
  // Two towers on a plate that meet again at the top: pockets that join.
  arch: new Float32Array([...geo(new BoxGeometry(12, 12, 20), -12, 0, 12), ...geo(new BoxGeometry(10, 12, 22), 11, 0, 13), ...geo(new BoxGeometry(36, 12.3, 8), 0, 0.1, 26)]),
  ball: new Float32Array(geo(new SphereGeometry(11, 40, 28), 30, -20, 11)),
  knot: new Float32Array(geo(new TorusKnotGeometry(10, 4.5, 120, 18), 0, 0, 16)),
}
const printer = RESIN_PRINTERS.find((p) => /Saturn 4/.test(p.name))!
const H: HollowSettings = { wall: 1.5, drain: true, diameter: 2.5, holes: 2 }
const plans: Record<string, Partial<HollowSettings>> = {
  plain: {},
  'changing wall': { wallTop: 2.6, base: 2, detail: 'fine' },
  'solid base': { solidBase: 4, detail: 'coarse', drain: false },
  lattice: { infill: 'lattice', infillCell: 5, infillBar: 1.2, raised: true },
  posts: { infill: 'posts', infillCell: 4, infillBar: 1 },
}
const near = { ...DEFAULT_RESIN, layerHeight: 0.1 }
let vented: ReturnType<typeof planVents> = []
for (const [m, positions] of Object.entries(models)) {
  for (const [k, change] of Object.entries(plans)) {
    const job = { positions, printer, settings: { ...near, mirror: k === 'lattice' }, softwareVersion: 't', hollow: { ...H, ...change }, hollowOnly: true }
    const a = sliceResin(job), b = sliceResin({ ...job, fast: true })
    assert.deepStrictEqual(b.hollow, a.hollow, `${m}, ${k}: plan`)
    const g = a.inside!.grid, f = b.inside!.grid
    assert.ok(g && f, `${m}, ${k}: something is hollow`)
    assert.ok(Buffer.from(f.inner.buffer).equals(Buffer.from(g.inner.buffer)), `${m}, ${k}: inside`)
    assert.ok(Buffer.from(f.whole.buffer).equals(Buffer.from(g.whole.buffer)), `${m}, ${k}: whole`)
    assert.deepStrictEqual(bloodInsideMesh(g), insideMesh(g), `${m}, ${k}: surface`)
    const lows = lowSpots(g)
    assert.ok(lows.length)
    assert.deepStrictEqual(bloodLowSpots(g), lows, `${m}, ${k}: low spots`)
    for (const flat of [false, true]) {
      const v = planVents(positions, lows, 1, flat)
      assert.deepStrictEqual(planVents(positions, lows, 1, flat, bloodPiercer(positions)), v, `${m}, ${k}: air holes`)
      if (v.some(Boolean)) vented = v
    }
  }
  console.log(`ok ${m}: same hollow, surface, low spots and air holes`)
  const vents = vented.filter((v) => !!v)
  const jobs: Record<string, object> = {
    hollow: { hollow: H },
    'hollow with lattice and holes': { hollow: { ...H, ...plans.lattice }, vents },
    'hollow with posts, mirrored': { hollow: { ...H, ...plans.posts }, settings: { ...near, mirror: true } },
    'holes only': { vents },
    grown: { settings: { ...near, xyComp: 0.12, bottomXyComp: -0.2 } },
    shrunk: { settings: { ...near, xyComp: -0.15, antialias: false } },
    'shrunk a hair': { settings: { ...near, xyComp: -0.008 } },
    blurred: { settings: { ...near, blur: 2, aaLevel: 4 } },
    'blurred wide': { settings: { ...near, blur: 7 } },
    'blurred without grey': { settings: { ...near, blur: 1, antialias: false } },
    'z compensated': { settings: { ...near, zComp: 0.3 } },
    everything: { hollow: { ...H, ...plans.posts }, vents, settings: { ...near, zComp: 0.2, blur: 3, xyComp: 0.07, bottomXyComp: -0.1, aaLevel: 8 } },
  }
  for (const [k, change] of Object.entries(jobs)) {
    const job = { positions, printer, settings: near, softwareVersion: 't', cups: true, ...change }
    const a = sliceResin(job), b = sliceResin({ ...job, fast: true })
    for (const f of ['islands', 'islandCount', 'cups', 'areas', 'volumeMm3', 'printSeconds', 'bytes', 'hollow'] as const) assert.deepStrictEqual(b[f], a[f], `${m}, ${k}: ${f}`)
    a.parts.forEach((x, i) => i && assert.ok(Buffer.from(x).equals(Buffer.from(b.parts[i]!)), `${m}, ${k}: layer ${i}`))
  }
  console.log(`ok ${m}: same print file in ${Object.keys(jobs).length} ways`)
}
