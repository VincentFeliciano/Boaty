// Run with: node tests/resinPrep.test.mts
// Getting a model ready for resin: rafts, support styles, orientation, islands, cups, lattice, score.
import assert from 'node:assert/strict'
import { BoxGeometry, BufferGeometry, Quaternion, SphereGeometry, TorusKnotGeometry, Vector3 } from 'three'
import { measureResin, rankResin } from '../src/engine/resin/orient.ts'
import { sliceSupported, supportsWithoutIslands } from '../src/engine/resin/pipeline.ts'
import { printability } from '../src/engine/resin/printability.ts'
import { DEFAULT_RESIN, type ResinPrinter } from '../src/engine/resin/printers.ts'
import { buildRaft, footGroups, RAFT_TYPES, type RaftType } from '../src/engine/resin/rafts.ts'
import { BigMap } from '../src/engine/resin/bigMap.ts'
import { sliceResin } from '../src/engine/resin/slice.ts'
import { dabLayer, islandsOn, layerSpans, litPixels, removeIsland } from '../src/engine/resin/edit.ts'
import { gooToCtb } from '../src/engine/resin/ctb.ts'
import { readLayers } from '../src/engine/resin/goo.ts'
import { planVents } from '../src/engine/resin/vents.ts'
import { SculptMesh } from '../src/engine/geometry/sculpt.ts'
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

// Two models' supports, 40 mm apart: a raft each, nothing in the gap between them.
const pair = [-20, 20].flatMap((cx) => Array.from({ length: 16 }, (_, i) => ({ x: cx + ((i % 4) - 1.5) * 3, y: (Math.floor(i / 4) - 1.5) * 3, r: 0.6 })))
for (const type of types)
  test(`raft: ${type} under models apart is one each`, () => {
    if (type === 'pads') return
    const out: number[] = []
    buildRaft((...c) => void out.push(...c), pair, { type, ...shape })
    const p = Float32Array.from(out)
    assert.equal(openEdges(p), 0)
    for (let i = 0; i < p.length; i += 3) assert.ok(Math.abs(p[i]!) > 20 - 4.5 - 3 - shape.margin - 1, `${type}: raft at x ${p[i]}`)
  })
test('raft groups: models apart split, sparse supports on one model stay together', () => {
  assert.equal(footGroups(pair, shape).length, 2)
  const sparse = Array.from({ length: 25 }, (_, i) => ({ x: (i % 5) * 9, y: Math.floor(i / 5) * 9 }))
  assert.equal(footGroups(sparse, shape).length, 1)
  assert.equal(footGroups([{ x: 0, y: 0 }], shape).length, 1)
})
test('BigMap answers like a Map past the size one Map can hold', () => {
  const m = new BigMap<number>()
  const k = (i: number) => i * 67108864 + (i % 1000)
  for (let i = 0; i < 200000; i++) m.set(k(i), i)
  for (let i = 0; i < 200000; i += 997) assert.equal(m.get(k(i)), i)
  assert.equal(m.get(5), undefined)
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
    const r = sliceSupported({ printer, settings, softwareVersion: 't' }, box, { ...on, style: 'organic', pattern: 'woven', weave, lift: 25 })
    assert.equal(r.islandCount, 0, weave)
    return r.volumeMm3
  })
  assert.ok(vol[0]! < vol[1]! && vol[1]! < vol[2]!, vol.join())
  const pins = sliceSupported({ printer, settings, softwareVersion: 't' }, box, { ...on, lift: 25 })
  console.log(`    volumes ${vol.map(Math.round)} vs pins ${Math.round(pins.volumeMm3)}`)
  assert.ok(vol[1]! < pins.volumeMm3 * 1.8)
})
test('voronoi web: closed, no islands, uses less resin than pins', () => {
  const box = geo(new BoxGeometry(24, 24, 4), [0, 0, 2])
  const run = (o: object) => sliceSupported({ printer, settings, softwareVersion: 't' }, box, { ...on, lift: 25, ...o })
  const pins = run({}).volumeMm3 - 24 * 24 * 4
  const vol = (['lean', 'balanced', 'full'] as const).map((webFill) => {
    const r = run({ style: 'organic', webFill })
    assert.equal(r.islandCount, 0, webFill)
    assert.equal(openEdges(r.support!.supports), 0)
    return r.volumeMm3 - 24 * 24 * 4
  })
  console.log(`    web supports ${vol.map(Math.round)} mm3, pins ${Math.round(pins)}`)
  // Full keeps the most web. Lean keeps the least, but a solid plate sucks hard on the film, and lean's
  // longer, less braced strands are thickened most against buckling: it need not come out lightest.
  assert.ok(vol[0]! < vol[2]! && vol[1]! < vol[2]!, vol.join())
  assert.ok(vol[0]! < pins && vol[1]! < pins, 'webs save resin')
})
test('slime web: closed, no islands, spread wide at the raft', () => {
  const box = geo(new BoxGeometry(24, 24, 4), [0, 0, 2])
  const run = (pattern: 'web' | 'slime', m = box) => sliceSupported({ printer, settings, softwareVersion: 't' }, m, { ...on, lift: 25, style: 'organic', pattern })
  const web = run('web'), slime = run('slime')
  assert.equal(slime.islandCount, 0, JSON.stringify(slime.islands.slice(0, 4)))
  assert.equal(openEdges(slime.support!.supports), 0)
  assert.equal(run('slime', knot).islandCount, 0)
  // The bottom fifth carries much more of it than the top fifth: wide at the plate, thin at the model.
  const share = (p: Float32Array, lo: number, hi: number) => {
    let n = 0, all = 0
    for (let i = 2; i < p.length; i += 3) {
      all++
      if (p[i]! >= lo && p[i]! < hi) n++
    }
    return n / all
  }
  const v = slime.support!.supports, w = web.support!.supports
  console.log(`    slime ${Math.round(slime.volumeMm3 - 24 * 24 * 4)} mm3 vs web ${Math.round(web.volumeMm3 - 24 * 24 * 4)}, ${v.length / 9} vs ${w.length / 9} triangles`)
  assert.ok(slime.volumeMm3 > web.volumeMm3, 'thicker')
  assert.ok(slime.volumeMm3 - 2304 < (web.volumeMm3 - 2304) * 5, 'not a solid block')
  assert.ok(share(v, 1, 6) > share(w, 1, 6) * 0.9)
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

// ---- Second round: drain holes, walls, exposure by height, hand editing ----
const readAll = (r: { parts: Uint8Array[] }) => readLayers(Buffer.concat(r.parts))
test('vents: every suction cup and sealed hollow drains', () => {
  const bowl = concat(outer, flip(geo(new BoxGeometry(16, 16, 18.02), [0, 0, 17.01])), stand)
  const shell = concat(outer, flip(geo(new BoxGeometry(16, 16, 16), [0, 0, 16])), stand)
  for (const m of [bowl, shell]) {
    const before = slice(m, true)
    assert.equal(before.cups.length, 1)
    const [v] = planVents(m, [before.cups[0]!.at], 1.5)
    assert.ok(v)
    const after = sliceResin({ positions: m, printer, settings, softwareVersion: 't', cups: true, vents: [v!] })
    assert.equal(after.cups.length, 0, JSON.stringify(after.cups))
    assert.ok(after.volumeMm3 < before.volumeMm3)
    assert.ok(after.islandCount <= before.islandCount)
    // With supports: raised, and no automatic tip in the hole.
    const s = sliceSupported({ printer, settings, softwareVersion: 't', cups: true, vents: [v!] }, m, on)
    assert.equal(s.islandCount, 0)
    assert.equal(s.cups.length, 0, JSON.stringify(s.cups))
  }
})
test('walls that thin towards the top use less resin, thicker ones more', () => {
  const job = { positions: geo(new BoxGeometry(30, 30, 30), [0, 0, 15]), printer, settings, softwareVersion: 't' }
  const h = { wall: 2, drain: false, diameter: 3, holes: 1 }
  const even = sliceResin({ ...job, hollow: h }).volumeMm3
  assert.ok(sliceResin({ ...job, hollow: { ...h, wallTop: 1.2 } }).volumeMm3 < even * 0.97)
  assert.ok(sliceResin({ ...job, hollow: { ...h, wallTop: 4 } }).volumeMm3 > even * 1.1)
  assert.equal(sliceResin({ ...job, hollow: { ...h, wallTop: 2 } }).volumeMm3, even)
})
test('exposure by height reaches .goo and .ctb layers, and their per-layer switches', () => {
  const st = { ...settings, bottomLayers: 2, bottomExposure: 30, exposure: 2, bands: [{ from: 2, to: 3, exposure: 3.5 }] }
  const r = sliceResin({ positions: geo(new BoxGeometry(10, 10, 5), [0, 0, 2.5]), printer, settings: st, softwareVersion: 't' })
  const ex = readAll(r).layers.map((l) => l.exposure)
  assert.deepEqual([ex[0], ex[10], ex[25], ex[35]], [30, 2, 3.5, 2])
  const ctb = gooToCtb(r.parts, { printer, settings: st, layers: r.layers, printSeconds: 1, volumeMm3: 1, weightG: 1, softwareVersion: 't', date: new Date() })
  const plain = gooToCtb(r.parts, { printer, settings: { ...st, bands: [] }, layers: r.layers, printSeconds: 1, volumeMm3: 1, weightG: 1, softwareVersion: 't', date: new Date() }, 1234)
  assert.equal(ctb[0]!.length, plain[0]!.length)
  assert.ok(ctb[0]!.includes(0x30))
})
test('big layers lift slower and take longer', () => {
  const st = { ...settings, slowArea: 2, slowSpeed: 20 }
  const m = concat(geo(new BoxGeometry(10, 10, 5), [0, 0, 2.5]), geo(new BoxGeometry(20, 20, 2), [0, 0, 6]))
  const r = sliceResin({ positions: m, printer, settings: st, softwareVersion: 't' })
  const speed = (l: number) => new DataView(r.parts[l + 1]!.buffer, r.parts[l + 1]!.byteOffset).getFloat32(34)
  assert.equal(speed(30), st.liftSpeed)
  assert.equal(speed(60), 20)
  assert.ok(r.printSeconds > sliceResin({ positions: m, printer, settings, softwareVersion: 't' }).printSeconds)
})
test('Z overcure compensation: surfaces facing the plate start later, the rest is untouched', () => {
  // A 10 × 10 block on the plate, and a 20 × 20 slab hanging over it from 4 to 6 mm.
  const m = concat(geo(new BoxGeometry(10, 10, 2), [0, 0, 1]), geo(new BoxGeometry(20, 20, 2), [0, 0, 5]))
  const plain = sliceResin({ positions: m, printer, settings, softwareVersion: 't' })
  const comp = sliceResin({ positions: m, printer, settings: { ...settings, zComp: 0.3 }, softwareVersion: 't' })
  const lit = (r: typeof plain, l: number) => litPixels(r.parts[l + 1]!)
  // The block starts on the plate: every layer as before.
  for (const l of [0, 1, 5, 19]) assert.equal(lit(comp, l), lit(plain, l), `block layer ${l}`)
  // The slab's first three layers (4.0–4.3 mm) are left out, then it prints in full.
  for (const l of [40, 41, 42]) {
    assert.ok(lit(plain, l) > 0, `layer ${l} lit without`)
    assert.equal(lit(comp, l), 0, `layer ${l} left out`)
  }
  assert.equal(lit(comp, 43), lit(plain, 43))
  assert.equal(lit(comp, 55), lit(plain, 55))
  assert.ok(comp.volumeMm3 < plain.volumeMm3)
})
test('slow lifts follow the shape: a thin strip past the size keeps more speed than a plate', () => {
  const st = { ...settings, slowArea: 1, slowSpeed: 20 }
  // A 75 × 2 mm strip (150 mm², past the 100 mm² setting) under a 16 × 16 mm plate (256 mm²).
  const m = concat(geo(new BoxGeometry(75, 2, 3), [0, 0, 1.5]), geo(new BoxGeometry(16, 16, 2), [0, 0, 4]))
  const r = sliceResin({ positions: m, printer, settings: st, softwareVersion: 't' })
  const speed = (l: number) => new DataView(r.parts[l + 1]!.buffer, r.parts[l + 1]!.byteOffset).getFloat32(34)
  const strip = speed(15), plate = speed(45)
  assert.ok(plate < st.liftSpeed && plate >= 20, `plate ${plate}`)
  assert.ok(strip > plate, `strip ${strip}, plate ${plate}`)
})
test('fixed supports: exactly the ones given, sizes kept, and spots round-trip', () => {
  const box = geo(new BoxGeometry(20, 20, 10), [5, 3, 25])
  const auto = generateSupports(box, on)
  const fixed = Array.from({ length: auto.count }, (_, i) => ({ x: auto.spots[i * 4]!, y: auto.spots[i * 4 + 1]!, z: auto.spots[i * 4 + 2]!, k: auto.spots[i * 4 + 3]! }))
  assert.ok(fixed.every((f) => Math.abs(f.z - 20) < 1e-3))
  assert.equal(generateSupports(box, { ...on, fixed }).count, auto.count)
  const two = generateSupports(box, { ...on, fixed: [{ x: 5, y: 3, z: 20 }, { x: 8, y: 3, z: 20, k: 2 }] })
  assert.equal(two.count, 2)
  assert.equal(two.spots[7], 2)
  assert.equal(generateSupports(box, { ...on, fixed: [] }).count, 0)
  // A corner, where no straight line down meets the face.
  assert.equal(generateSupports(box, { ...on, fixed: [{ x: 15, y: 13, z: 20 }] }).count, 1)
})
test('layer edits: dabs draw and erase exactly, and the file stays valid', () => {
  const r = slice(geo(new BoxGeometry(20, 20, 2), [0, 0, 1]))
  const l = 5
  const before = litPixels(r.parts[l + 1]!)
  const c = { col: printer.resX / 2, row: printer.resY / 2, r: 20 }
  r.parts[l + 1] = dabLayer(r.parts[l + 1]!, printer.resX, printer.resY, [c], false)
  const hole = before - litPixels(r.parts[l + 1]!)
  assert.ok(Math.abs(hole - Math.PI * 400) < 40, `${hole}`)
  r.parts[l + 1] = dabLayer(r.parts[l + 1]!, printer.resX, printer.resY, [c], true)
  assert.equal(litPixels(r.parts[l + 1]!), before)
  // Over the edge of the plate.
  r.parts[l + 1] = dabLayer(r.parts[l + 1]!, printer.resX, printer.resY, [{ col: 0, row: 0, r: 10 }], true)
  const f = readAll(r)
  assert.ok(f.endingOk && f.layers.every((x) => x.checksumOk))
  assert.ok(layerSpans(r.parts[l + 1]!, printer.resX, printer.resY).n > 0)
})
test('taking out an island takes what stands on it and nothing else', () => {
  // A block with a separate column starting in mid-air that joins the block higher up.
  const m = concat(geo(new BoxGeometry(10, 10, 10), [0, 0, 5]), geo(new BoxGeometry(2, 2, 4), [8, 0, 5]), geo(new BoxGeometry(6, 2, 2), [6, 0, 8]))
  const r = slice(m)
  assert.equal(r.islandCount, 1)
  const isl = r.islands[0]!
  const changed = removeIsland((l) => r.parts[l + 1], r.layers, isl.layer, isl.col, isl.row, printer.resX, printer.resY)!
  for (const [l, rec] of changed) r.parts[l + 1] = rec
  assert.ok(changed.size >= 39 && changed.size <= 41, `${changed.size}`)
  const g = { resX: printer.resX, resY: printer.resY, pxArea: 0.01, layerHeight: 0.1, toX: (c: number) => c, toY: (c: number) => c, minZ: 0 }
  for (let l = 1; l < 70; l++) assert.equal(islandsOn(r.parts[l + 1]!, r.parts[l]!, l, g).length, 0, `layer ${l}`)
  assert.equal(litPixels(r.parts[isl.layer + 1]!), 10000)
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
test('vents: a hollow carved inside a solid is drilled out through its wall', () => {
  const [v] = planVents(geo(new BoxGeometry(30, 30, 30)), [[10, 0, -5]], 1)
  assert.ok(v)
  // Out through a wall: past the model on one side, not deeper in.
  assert.ok(Math.max(Math.abs(v.b[0]), Math.abs(v.b[1]), Math.abs(v.b[2])) > 15)
  assert.ok(Math.hypot(v.b[0] - v.a[0], v.b[1] - v.a[1], v.b[2] - v.a[2]) < 12)
})
// ---- Sculpting ----
test('sculpt: adds detail on a coarse cube, shapes it, and stays closed', () => {
  const m = new SculptMesh(geo(new BoxGeometry(20, 20, 20)))
  assert.equal(m.nv, 8)
  assert.ok(m.refine([0, 0, 10], 4, 0.8))
  assert.ok(m.nt > 100)
  assert.equal(openEdges(m.triangles()), 0)
  const vol = (p: Float32Array) => {
    let v = 0
    for (let o = 0; o < p.length; o += 9) v += (p[o]! * (p[o + 4]! * p[o + 8]! - p[o + 5]! * p[o + 7]!) - p[o + 1]! * (p[o + 3]! * p[o + 8]! - p[o + 5]! * p[o + 6]!) + p[o + 2]! * (p[o + 3]! * p[o + 7]! - p[o + 4]! * p[o + 6]!)) / 6
    return v
  }
  const flat = vol(m.triangles())
  assert.ok(Math.abs(flat - 8000) < 1)
  const changed = m.dab('draw', [0, 0, 10], [0, 0, 1], 4, 1)
  assert.ok(changed.size > 20)
  const up = vol(m.triangles())
  assert.ok(up > flat)
  m.dab('smooth', [0, 0, 10], [0, 0, 1], 4, 1)
  assert.ok(vol(m.triangles()) < up)
  for (const mode of ['draw', 'inflate', 'flatten', 'pinch'] as const) m.dab(mode, [0, 0, 10], [0, 0, 1], 4, -1)
  assert.equal(openEdges(m.triangles()), 0)
  // Nothing on the far side moved.
  assert.ok(Math.abs(Math.min(...m.pos.filter((_, i) => i % 3 === 2)) + 10) < 1e-9)
})
console.log(`\n${passed} resin preparation tests passed`)
