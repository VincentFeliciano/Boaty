// Run with: node tests/resinPrep.test.mts
// Getting a model ready for resin: rafts, support styles, orientation, islands, cups, lattice, score.
import assert from 'node:assert/strict'
import { BoxGeometry, BufferGeometry, Quaternion, SphereGeometry, TorusKnotGeometry, Vector3 } from 'three'
import { measureResin, rankResin } from '../src/engine/resin/orient.ts'
import { sliceSupported, supportsWithoutIslands } from '../src/engine/resin/pipeline.ts'
import { printability } from '../src/engine/resin/printability.ts'
import { DEFAULT_RESIN, type ResinPrinter } from '../src/engine/resin/printers.ts'
import { buildRaft, RAFT_TYPES, type RaftType } from '../src/engine/resin/rafts.ts'
import { sliceResin } from '../src/engine/resin/slice.ts'
import { DEFAULT_SUPPORTS, generateSupports, SUPPORT_PRESETS } from '../src/engine/resin/supports.ts'

let passed = 0
function test(name: string, fn: () => void) {
  const t = performance.now()
  try {
    fn()
    passed++
    console.log(`ok  ${name} (${Math.round(performance.now() - t)} ms)`)
  } catch (err) {
    console.error(`FAIL ${name}`)
    process.exitCode = 1
    console.error(String(err).slice(0, 400), String((err as Error).stack).match(/resinPrep.test.mts:d+/)?.[0])
  }
}
const printer: ResinPrinter = { id: 't', name: 'Test', resX: 800, resY: 600, sizeX: 80, sizeY: 60, sizeZ: 100 }
const settings = { ...DEFAULT_RESIN, layerHeight: 0.1, antialias: false }
const on = { ...DEFAULT_SUPPORTS, enabled: true }
const geo = (g: BufferGeometry, at: [number, number, number] = [0, 0, 0]) => {
  const n = g.index ? g.toNonIndexed() : g
  n.translate(...at)
  return new Float32Array(n.getAttribute('position').array)
}
const concat = (...a: Float32Array[]) => {
  const out = new Float32Array(a.reduce((s, x) => s + x.length, 0))
  let o = 0
  for (const x of a) {
    out.set(x, o)
    o += x.length
  }
  return out
}
/** A solid turned inside out: cuts a hole in what it overlaps. */
const flip = (p: Float32Array) => {
  const o = p.slice()
  for (let i = 0; i < o.length; i += 9) {
    o.set(p.subarray(i + 6, i + 9), i + 3)
    o.set(p.subarray(i + 3, i + 6), i + 6)
  }
  return o
}
const slice = (positions: Float32Array, cups = false) => sliceResin({ positions, printer, settings, softwareVersion: 't', cups })
/** Edges not used equally often each way: gaps in a surface. */
function openEdges(p: Float32Array) {
  const k = (i: number) => `${Math.round(p[i]! * 1e4)},${Math.round(p[i + 1]! * 1e4)},${Math.round(p[i + 2]! * 1e4)}`
  const n = new Map<string, number>()
  for (let t = 0; t < p.length; t += 9)
    for (const [a, b] of [[0, 3], [3, 6], [6, 0]]) {
      const x = k(t + a!)
      const y = k(t + b!)
      if (x === y) continue
      const key = x < y ? `${x}|${y}` : `${y}|${x}`
      n.set(key, (n.get(key) ?? 0) + (x < y ? 1 : -1))
    }
  return [...n.values()].filter((v) => v !== 0).length
}
const turned = (p: Float32Array, q: Quaternion) => {
  const v = new Vector3()
  const o = new Float32Array(p.length)
  for (let i = 0; i < p.length; i += 3) v.set(p[i]!, p[i + 1]!, p[i + 2]!).applyQuaternion(q).toArray(o, i)
  return o
}

const types = Object.keys(RAFT_TYPES) as RaftType[]
const feet = [-12, -4, 4, 12].flatMap((x) => [-8, 0, 8].map((y) => ({ x, y, r: 1.2 })))
const shape = { thickness: 1, margin: 2.5, slope: 45, bar: 1.2, cell: 5 }
const raftVolume: Partial<Record<RaftType, number>> = {}
for (const type of types)
  test(`raft: ${type} is closed and prints`, () => {
    const out: number[] = []
    buildRaft((...c) => void out.push(...c), feet, { type, ...shape })
    const p = Float32Array.from(out)
    assert.ok(p.length > 0)
    assert.ok(p.every(Number.isFinite))
    assert.equal(openEdges(p), 0)
    const r = slice(p)
    assert.equal(r.islandCount, 0)
    raftVolume[type] = r.volumeMm3
  })
test('open rafts use less resin than solid ones, and all differ', () => {
  for (const t of types) if (t !== 'solid') assert.ok(raftVolume[t]! < raftVolume.solid! * 0.95, `${t} ${raftVolume[t]} vs ${raftVolume.solid}`)
  assert.equal(new Set(types.map((t) => Math.round(raftVolume[t]!))).size, types.length)
})

const knot = geo(new TorusKnotGeometry(10, 2.5, 96, 12), [0, 0, 16])
for (const style of ['pins', 'tree', 'organic'] as const)
  for (const type of types)
    test(`${style} on ${type}: no islands`, () => {
      const r = sliceSupported({ printer, settings, softwareVersion: 't' }, knot, { ...on, style, raftType: type })
      assert.equal(r.islandCount, 0, JSON.stringify(r.islands.slice(0, 4)))
      assert.ok(r.support!.count > 10)
    })
test('every support solid is closed, in every style and tip', () => {
  for (const style of ['pins', 'tree', 'organic'] as const)
    for (const tipShape of ['cone', 'ball'] as const) {
      const g = generateSupports(knot, { ...on, style, tipShape, raftType: 'cross' })
      assert.ok(g.supports.every(Number.isFinite))
      assert.equal(openEdges(g.supports), 0)
    }
})
test('organic: every weave is one connected skin, denser weaves use more', () => {
  const box = geo(new BoxGeometry(20, 20, 4), [0, 0, 2])
  const vol = (['open', 'medium', 'dense'] as const).map((weave) => {
    const r = sliceSupported({ printer, settings, softwareVersion: 't' }, box, { ...on, style: 'organic', weave, lift: 25 })
    assert.equal(r.islandCount, 0, weave)
    return r.volumeMm3
  })
  assert.ok(vol[0]! < vol[1]! && vol[1]! < vol[2]!, vol.join())
  const pins = sliceSupported({ printer, settings, softwareVersion: 't' }, box, { ...on, lift: 25 })
  console.log(`    volumes ${vol.map(Math.round)} vs pins ${Math.round(pins.volumeMm3)}`)
  assert.ok(vol[1]! < pins.volumeMm3 * 1.8)
})
test('parts buried inside other parts get no supports', () => {
  const m = concat(geo(new BoxGeometry(10, 10, 10), [0, 0, 5]), geo(new BoxGeometry(2, 2, 2), [0, 0, 6]))
  const g = generateSupports(m, on)
  assert.equal(g.missed, 0)
  assert.equal(g.onModel, 0)
})
test('every preset holds the knot', () => {
  for (const [k, p] of Object.entries(SUPPORT_PRESETS)) {
    const r = sliceSupported({ printer, settings, softwareVersion: 't' }, knot, { ...on, ...p })
    assert.equal(r.islandCount, 0, k)
  }
})
test('avoiding keeps posts off the model', () => {
  const a = generateSupports(knot, { ...on, avoid: true })
  const b = generateSupports(knot, { ...on, avoid: false })
  assert.ok(a.onModel < b.onModel, `${a.onModel} vs ${b.onModel}`)
  const none = generateSupports(knot, { ...on, avoid: false, onModel: false })
  assert.equal(none.onModel, 0)
  assert.ok(none.missed >= 1)
})
test('a blocked spot gets no automatic supports', () => {
  const box = geo(new BoxGeometry(20, 20, 10), [0, 0, 5])
  const near = (c: ArrayLike<number>) => {
    let n = 0
    for (let i = 0; i < c.length; i += 2) if (Math.hypot(c[i]!, c[i + 1]!) < 4) n++
    return n
  }
  assert.ok(near(generateSupports(box, on).contacts) > 0)
  assert.equal(near(generateSupports(box, { ...on, block: [{ x: 0, y: 0, z: 0, r: 5 }] }).contacts), 0)
})
test('flat on the plate: supports only under overhangs, the model stays at 0', () => {
  const t = concat(geo(new BoxGeometry(6, 6, 20), [0, 0, 10]), geo(new BoxGeometry(24, 6, 3), [0, 0, 18.5]))
  const g = generateSupports(t, { ...on, lift: 0 })
  let z = Infinity
  for (let i = 2; i < g.positions.length - g.supports.length; i += 3) z = Math.min(z, g.positions[i]!)
  assert.ok(Math.abs(z) < 1e-4)
  assert.ok(g.count > 0)
  for (let i = 0; i < g.contacts.length; i += 2) assert.ok(Math.abs(g.contacts[i]!) > 2.9, `${g.contacts[i]}`)
  assert.equal(slice(g.positions).islandCount, 0)
})
test('islands clear themselves', () => {
  // Stalactites far thinner than the spacing, under settings too sparse to catch them.
  const parts = [geo(new BoxGeometry(30, 30, 2), [0, 0, 20]), geo(new BoxGeometry(3, 3, 22), [14, 14, 11])]
  for (const [x, y, l] of [[-9, 3, 6], [2, -7, 9], [7, 5, 4], [-4, -9, 12]] as const) parts.push(geo(new BoxGeometry(0.5, 0.5, l), [x, y, 19 - l / 2]))
  const r = supportsWithoutIslands(concat(...parts), { ...on, spacing: 10, edges: false, anchors: false, angle: 10 }, 0.1, settings)
  assert.equal(slice(r.gen.positions).islandCount, 0)
})

const size = { x: 80, y: 60, z: 95 }
test('orient: a flat plate tilts for a gentle peel and lies down for speed', () => {
  const plate = geo(new BoxGeometry(50, 40, 3), [0, 0, 1.5])
  const now = measureResin({ positions: plate, goal: 'balanced', size })
  const peel = rankResin({ positions: plate, goal: 'peel', size })[0]!
  const fast = rankResin({ positions: plate, goal: 'fast', size })[0]!
  assert.ok(peel.peak < now.peak * 0.4, `${peel.peak} vs ${now.peak}`)
  assert.ok(fast.height < 15, `${fast.height}`)
  assert.ok(peel.fits && fast.fits)
})
test('orient: ranked best first, and no worse than an awkward start', () => {
  const bad = turned(knot, new Quaternion().setFromAxisAngle(new Vector3(1, 1, 0).normalize(), 1.1))
  const list = rankResin({ positions: bad, goal: 'balanced', size })
  assert.ok(list.length >= 3)
  for (let i = 1; i < list.length; i++) assert.ok(list[i]!.score >= list[i - 1]!.score)
  const now = measureResin({ positions: bad, goal: 'balanced', size })
  assert.ok(list[0]!.overhang <= now.overhang * 1.2 && list[0]!.peak <= now.peak * 1.2)
})
test('orient: a bar that only fits some ways up still fits', () => {
  const r = rankResin({ positions: geo(new BoxGeometry(90, 8, 8)), goal: 'balanced', size })[0]!
  assert.ok(r.fits)
})
test('orient: the clean side stays free of support marks', () => {
  const p = geo(new BoxGeometry(30, 20, 10))
  for (const clean of ['top', 'bottom', 'front', 'left'] as const) {
    const r = rankResin({ positions: p, goal: 'balanced', clean, size })[0]!
    assert.ok(r.marks < 1, `${clean}: ${r.marks}`)
  }
})

const stand = geo(new BoxGeometry(2, 2, 6.05), [9, 9, 3])
const outer = geo(new BoxGeometry(20, 20, 20), [0, 0, 16])
test('cups: printed rim first it is a suction cup, rim last it is not', () => {
  // Rim first: the hollow is sealed by the film from the first layer and by the floor at the end.
  const rimFirst = slice(concat(outer, flip(geo(new BoxGeometry(16, 16, 18.02), [0, 0, 14.99])), stand), true)
  const rimLast = slice(concat(outer, flip(geo(new BoxGeometry(16, 16, 18.02), [0, 0, 17.01])), stand), true)
  console.log('    rim first', JSON.stringify(rimFirst.cups), 'rim last', JSON.stringify(rimLast.cups))
  assert.equal(rimFirst.cups.length + rimLast.cups.length, 1)
})
test('cups: a sealed hollow is trapped resin until it has a drain', () => {
  const shell = concat(outer, flip(geo(new BoxGeometry(16, 16, 16), [0, 0, 16])), stand)
  const r = slice(shell, true)
  assert.equal(r.cups[0]?.kind, 'trapped')
  assert.ok(Math.abs(r.cups[0]!.volumeMm3 - 4096) < 300, `${r.cups[0]!.volumeMm3}`)
  const drained = slice(concat(shell, flip(geo(new BoxGeometry(3, 3, 2), [0, 0, 7]))), true)
  assert.equal(drained.cups.filter((c) => c.kind === 'trapped').length, 0)
  const o = { plateArea: 4800, bottomLayers: 4, layerHeight: 0.1, height: 26 }
  const s = printability(r, o)
  assert.ok(s.score < printability(drained, o).score)
  assert.ok(s.findings.some((f) => f.level === 'bad' && /sealed/.test(f.text)))
})
test('cups: a plain solid has none', () => assert.equal(slice(knot, true).cups.length, 0))

test('lattice infill: between empty and solid, with no new islands', () => {
  const job = { positions: geo(new BoxGeometry(30, 30, 30), [0, 0, 15]), printer, settings, softwareVersion: 't' }
  const h = { wall: 2, drain: false, diameter: 3, holes: 1 }
  const solid = sliceResin(job)
  const empty = sliceResin({ ...job, hollow: h })
  const lattice = sliceResin({ ...job, hollow: { ...h, infill: 'lattice' as const, infillCell: 8, infillBar: 1 } })
  assert.ok(lattice.volumeMm3 > empty.volumeMm3 * 1.02, `${lattice.volumeMm3} vs ${empty.volumeMm3}`)
  assert.ok(lattice.volumeMm3 < solid.volumeMm3 * 0.8)
  assert.ok(lattice.islandCount <= empty.islandCount, `${lattice.islandCount} vs ${empty.islandCount}`)
})
test('elephant foot: bottom layers shrink, others do not', () => {
  const r = sliceResin({ positions: geo(new BoxGeometry(20, 20, 4), [0, 0, 2]), printer, settings: { ...settings, bottomXyComp: -0.2 }, softwareVersion: 't' })
  assert.ok(r.areas[0]! < 388, `${r.areas[0]}`)
  assert.ok(Math.abs(r.areas.at(-1)! - 400) < 4)
})

test('a 200,000-triangle model orients and supports quickly', () => {
  const s = new SphereGeometry(20, 400, 250)
  const a = s.getAttribute('position')
  for (let i = 0; i < a.count; i++) {
    const f = 1 + 0.06 * Math.sin(a.getX(i) * 1.3) * Math.cos(a.getY(i) * 1.1) * Math.sin(a.getZ(i) * 0.9)
    a.setXYZ(i, a.getX(i) * f, a.getY(i) * f, a.getZ(i) * f + 22)
  }
  const p = geo(s)
  let t = performance.now()
  const r = rankResin({ positions: p, goal: 'balanced', size })
  const orient = performance.now() - t
  t = performance.now()
  const g = supportsWithoutIslands(p, { ...on, style: 'tree' }, 0.05, settings)
  const sup = performance.now() - t
  console.log(`    ${p.length / 9} triangles: orient ${Math.round(orient)} ms, supports ${Math.round(sup)} ms, ${g.gen.count} supports, ${g.fixes} fixes, ${g.gen.missed} missed`)
  assert.ok(r.length)
  assert.ok(orient < 20000 && sup < 60000)
})
console.log(`\n${passed} resin preparation tests passed`)
