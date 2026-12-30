// The fast engine (Blood) must give exactly what the original gives: same supports, same print file.
import assert from 'node:assert/strict'
import { DEFAULT_SUPPORTS, generateSupports, type SupportSettings } from '../src/engine/resin/supports.ts'
import { generateSupports as fast } from '../src/engine/resin/supportsFast.ts'
import { sliceSupported } from '../src/engine/resin/pipeline.ts'
import { DEFAULT_RESIN, RESIN_PRINTERS } from '../src/engine/resin/printers.ts'

type F = (u: number, v: number) => [number, number, number]
const surface = (nu: number, nv: number, f: F) => {
  const out: number[] = []
  const P = (i: number, j: number) => f(((i % nu) / nu) * 2 * Math.PI, (j / nv) * Math.PI)
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) out.push(...P(i, j), ...P(i + 1, j), ...P(i + 1, j + 1), ...P(i, j), ...P(i + 1, j + 1), ...P(i, j + 1))
  return out
}
const lump = (n: number, k: number) => surface(n, n, (u, v) => {
  const b = 1 + 0.22 * Math.sin(k * u + 3 * v) * Math.sin(v) + 0.13 * Math.sin((k + 4) * u) * Math.sin(11 * v)
  return [9 * b * Math.sin(v) * Math.cos(u), 9 * b * Math.sin(v) * Math.sin(u), 16 - 16 * b * Math.cos(v)]
})
const box = (x: number, y: number, z: number, a: number, b: number, c: number, turn = 0) => {
  const q = [[0, 0, 0], [a, 0, 0], [a, b, 0], [0, b, 0], [0, 0, c], [a, 0, c], [a, b, c], [0, b, c]].map(([X, Y, Z]) => [x + X!, y + Y! * Math.cos(turn) - Z! * Math.sin(turn), z + Y! * Math.sin(turn) + Z! * Math.cos(turn)])
  return [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [2, 3, 7], [2, 7, 6], [1, 2, 6], [1, 6, 5], [3, 0, 4], [3, 4, 7]].flatMap((t) => t.flatMap((i) => q[i]!))
}
const models: Record<string, Float32Array> = {
  lump: new Float32Array(lump(70, 5)),
  spiky: new Float32Array(lump(110, 9)),
  tilted: new Float32Array(box(0, 0, 0, 20, 12, 6, 0.5)),
  // Overlapping parts, a floating arm and far from the middle.
  parts: new Float32Array([...box(40, -30, 0, 8, 8, 25), ...box(40, -30, 20, 30, 6, 4), ...box(66, -30, 12, 4, 6, 10), ...box(44, -34, 9, 3, 16, 3)]),
}
const on = { ...DEFAULT_SUPPORTS, enabled: true }
const kinds: Record<string, Partial<SupportSettings>> = {
  pins: {},
  dense: { spacing: 1.75, lift: 8, angle: 30 },
  tree: { style: 'tree' },
  organic: { style: 'organic' },
  slime: { style: 'organic', pattern: 'slime' },
  flat: { lift: 0 },
  'by hand': { extra: [{ x: 3, y: 1, dz: 4 }], block: [{ x: 0, y: 0, z: 1, r: 3 }] },
}
let checks = 0
for (const [m, model] of Object.entries(models))
  for (const [k, change] of Object.entries(kinds)) {
    const a = generateSupports(model, { ...on, ...change }), b = fast(model, { ...on, ...change })
    assert.deepStrictEqual(b, a, `${m}, ${k}: supports differ`)
    checks++
  }

const printer = RESIN_PRINTERS.find((p) => /Saturn 4/.test(p.name))!
/** Every byte but the date in the header. */
const same = (a: Uint8Array[], b: Uint8Array[], what: string) => {
  assert.equal(b.length, a.length, what)
  a.forEach((x, i) => {
    const y = b[i]!
    assert.equal(y.length, x.length, `${what}: part ${i}`)
    const from = i ? 0 : 92
    if (!i) assert.ok(Buffer.from(x.slice(0, 60)).equals(Buffer.from(y.slice(0, 60))), `${what}: header`)
    assert.ok(Buffer.from(x.slice(from)).equals(Buffer.from(y.slice(from))), `${what}: part ${i} differs`)
  })
}
const base = { printer, settings: { ...DEFAULT_RESIN, layerHeight: 0.1 }, softwareVersion: 't', cups: true }
const hollow = { wall: 1.5, drain: true, diameter: 2.5, holes: 2 }
const jobs: Record<string, object> = {
  plain: {},
  mirrored: { settings: { ...base.settings, mirror: !base.settings.mirror } },
  'anti-aliased, compensated': { settings: { ...base.settings, antialias: true, blur: 2, xyComp: 0.05, bottomXyComp: -0.1, zComp: 0.2 } },
  hollow: { hollow },
}
for (const [m, model] of Object.entries(models))
  for (const [j, change] of Object.entries(jobs)) {
    const job = { ...base, ...change }
    const a = sliceSupported(job, model, on)
    const b = sliceSupported({ ...job, fast: true }, model, on)
    same(a.parts, b.parts, `${m}, ${j}`)
    // Slicing again with those supports, after changing something they don't depend on.
    const settings = { ...job.settings, exposure: job.settings.exposure + 0.5 }
    const c = sliceSupported({ ...job, settings }, model, on)
    const d = sliceSupported({ ...job, settings, fast: true }, model, on, undefined, sliceSupported({ ...job, hollow: undefined, fast: true } as typeof job, model, on).ready)
    same(c.parts, d.parts, `${m}, ${j}, reused`)
    assert.ok(d.took.reused)
    for (const f of ['islands', 'islandCount', 'cups', 'areas', 'volumeMm3', 'printSeconds', 'hollow'] as const) assert.deepStrictEqual(b[f], a[f], `${m}, ${j}: ${f}`)
    checks += 2
  }
// Scanning, repair and auto-orient, on sound and on broken meshes.
const { checkPrintability } = await import('../src/engine/geometry/printCheck.ts')
const { checkPrintability: fastCheck } = await import('../src/engine/geometry/printCheckFast.ts')
const { repairMesh } = await import('../src/engine/geometry/repair.ts')
const { repairMesh: fastRepair } = await import('../src/engine/geometry/repairFast.ts')
const { rankResin } = await import('../src/engine/resin/orient.ts')
const { rankResin: fastRank } = await import('../src/engine/resin/orientFast.ts')
const { checkEngine } = await import('../src/engine/engineCheck.ts')
let seed = 7
const roll = () => (seed = (seed * 48271) % 2147483647) / 2147483647
/** Holes, turned and doubled faces, hairline cracks and corrupt numbers. */
const damaged = (m: Float32Array) => {
  const out: number[] = []
  for (let t = 0; t < m.length; t += 9) {
    const v = Array.from(m.subarray(t, t + 9)), r = roll()
    if (r < 0.01) continue
    if (r < 0.03) out.push(...v)
    if (r > 0.97) v.push(...v.splice(3, 3))
    else if (r > 0.95) v[0]! += 0.0004
    else if (r > 0.949) v[4] = NaN
    out.push(...v)
  }
  return new Float32Array(out)
}
const meshes: Record<string, Float32Array> = { ...models }
for (const [m, model] of Object.entries(models)) meshes[`${m}, damaged`] = damaged(model)
// A wall inside, a cavity, one part inside out and one that sticks out through another.
meshes.shells = new Float32Array([...box(0, 0, 0, 10, 10, 10), ...box(10, 0, 0, 10, 10, 10), ...box(2, 2, 2, 5, 5, 5).reduce<number[]>((a, _, i, all) => (i % 9 ? a : [...a, ...all.slice(i, i + 3), ...all.slice(i + 6, i + 9), ...all.slice(i + 3, i + 6)]), []), ...box(15, 5, 5, 20, 2, 2)])
meshes.empty = new Float32Array(0)
for (const [m, positions] of Object.entries(meshes)) {
  const input = { positions, bed: { x: 200, y: 120, z: 200 }, fileWarnings: [], isPointCloud: false, minWall: 0.4 }
  assert.deepStrictEqual(fastCheck(input), checkPrintability(input), `${m}: scan`)
  assert.deepStrictEqual(fastRepair(positions), repairMesh(positions), `${m}: repair`)
  checks += 2
  if (/damaged/.test(m)) continue
  const turn = { positions, goal: 'balanced' as const, clean: 'front' as const, size: { x: 200, y: 120, z: 200 } }
  assert.deepStrictEqual(fastRank(turn), rankResin(turn), `${m}: orient`)
  checks++
}
checkEngine()

console.log(`Fast engine: ${checks} comparisons, all identical`)
