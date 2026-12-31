import assert from 'node:assert/strict'
import { BoxGeometry, SphereGeometry, type BufferGeometry } from 'three'
import { sliceResin, type HollowSettings } from '../src/engine/resin/slice.ts'
import { insideMesh, insideVolume, lowSpots } from '../src/engine/resin/inside.ts'
import { planVents } from '../src/engine/resin/vents.ts'
import { DEFAULT_RESIN } from '../src/engine/resin/printers.ts'

const printer = { id: 't', name: 't', resX: 1000, resY: 800, sizeX: 100, sizeY: 80, sizeZ: 100 }
const settings = { ...DEFAULT_RESIN, layerHeight: 0.1, antialias: false }
const geo = (g: BufferGeometry, at: [number, number, number] = [0, 0, 0]) => new Float32Array((g.index ? g.toNonIndexed() : g).translate(...at).getAttribute('position').array)
const join = (...a: Float32Array[]) => {
  const out = new Float32Array(a.reduce((n, x) => n + x.length, 0))
  let o = 0
  for (const x of a) out.set(x, (o += x.length) - x.length)
  return out
}
const base: HollowSettings = { wall: 2, drain: false, diameter: 3, holes: 1 }
const plan = (positions: Float32Array, hollow: Partial<HollowSettings> = {}, mirror = true) => sliceResin({ positions, printer, settings: { ...settings, mirror }, softwareVersion: 't', hollow: { ...base, ...hollow }, hollowOnly: true })
const volume = (m: { position: Float32Array; index: Uint32Array }) => {
  let v = 0
  const p = m.position
  for (let i = 0; i < m.index.length; i += 3) {
    const [a, b, c] = [m.index[i]! * 3, m.index[i + 1]! * 3, m.index[i + 2]! * 3]
    v += (p[a]! * (p[b + 1]! * p[c + 2]! - p[b + 2]! * p[c + 1]!) - p[a + 1]! * (p[b]! * p[c + 2]! - p[b + 2]! * p[c]!) + p[a + 2]! * (p[b]! * p[c + 1]! - p[b + 1]! * p[c]!)) / 6
  }
  return v
}
const near = (a: number, b: number, off: number, what: string) => assert.ok(Math.abs(a - b) <= off, `${what}: ${a} should be ${b} ± ${off}`)

for (const mirror of [true, false]) {
  // 30 x 20 x 24 box off centre: a 26 x 16 x 20 inside.
  const r = plan(geo(new BoxGeometry(30, 20, 24), [7, -4, 12]), {}, mirror)
  const g = r.inside!.grid!
  near(insideVolume(g), 26 * 16 * 20, 26 * 16 * 20 * 0.08, 'empty volume')
  near(r.inside!.solidMm3, 30 * 20 * 24, 60, 'whole volume')
  const m = insideMesh(g)
  const v = volume(m)
  assert.ok(v < 0, 'faces into the empty space')
  near(-v, 26 * 16 * 20, 26 * 16 * 20 * 0.09, 'mesh volume')
  const lo = [0, 1, 2].map((k) => m.position.reduce((a, x, i) => (i % 3 === k ? Math.min(a, x) : a), Infinity))
  const hi = [0, 1, 2].map((k) => m.position.reduce((a, x, i) => (i % 3 === k ? Math.max(a, x) : a), -Infinity))
  ;[-6, -12, 2].forEach((x, k) => near(lo[k]!, x, 0.5, `low side ${k}`))
  ;[20, 4, 22].forEach((x, k) => near(hi[k]!, x, 0.5, `high side ${k}`))
}
console.log('ok the inside is where it should be, with even walls, mirrored or not')

const box = geo(new BoxGeometry(30, 20, 24), [0, 0, 12])
const free = insideVolume(plan(box).inside!.grid!)
near(insideVolume(plan(box, { solidBase: 10 }).inside!.grid!), free * (12 / 20), free * 0.04, 'solid base')
const posts = 1 - insideVolume(plan(box, { infill: 'posts', infillCell: 5, infillBar: 2 }).inside!.grid!) / free
near(posts, 0.785 * (2 / 5) ** 2, 0.04, 'posts fill')
const lattice = 1 - insideVolume(plan(box, { infill: 'lattice', infillCell: 6, infillBar: 1 }).inside!.grid!) / free
near(lattice, 5.03 / 36, 0.05, 'lattice fill')
assert.equal(plan(geo(new BoxGeometry(3, 3, 3), [0, 0, 2])).inside!.grid, null)
console.log('ok solid base, posts and lattice fill as much as they say; thin parts stay solid')

// The slicer itself leaves the same inside.
const cut = sliceResin({ positions: box, printer, settings, softwareVersion: 't', hollow: base })
near(cut.volumeMm3, 30 * 20 * 24 - free, 200, 'what the print uses')
console.log('ok slicing leaves the same inside as shown')

// Two legs under one body: each leg is a pocket of its own until they meet.
const table = join(geo(new BoxGeometry(10, 12, 20), [-12, 0, 10]), geo(new BoxGeometry(10, 12, 16), [12, 0, 12]), geo(new BoxGeometry(34, 12, 12), [0, 0, 24]))
const lows = lowSpots(plan(table).inside!.grid!)
assert.equal(lows.length, 2)
const [l, r] = lows.sort((a, b) => a[0] - b[0])
near(l![2], 2, 0.4, 'left leg low spot'); near(r![2], 6, 0.4, 'right leg low spot')
near(l![0], -12, 0.6, 'left leg middle'); near(r![0], 12, 0.6, 'right leg middle')
const down = planVents(table, lows, 1)
assert.ok(down.every((v) => v && v.b[2] < v.a[2]), 'on supports: straight down')
const flat = planVents(table, [l!], 1, true)[0]!
assert.ok(flat && flat.b[2] > 1 && Math.abs(flat.b[2] - flat.a[2]) < 1e-6, 'flat on the plate: out of the side, clear of the plate')
console.log('ok one low spot per pocket, and holes that let air in')

// Those holes end every suction cup and trap.
const cupsWith = (vents: ReturnType<typeof planVents>) => sliceResin({ positions: table, printer, settings, softwareVersion: 't', hollow: base, cups: true, vents: vents.filter((v) => !!v) }).cups.length
const flatAll = planVents(table, lows, 1, true)
assert.ok(cupsWith([]) > 0)
assert.equal(cupsWith(flatAll), 0)
console.log('ok no suction cups left after them')

const ball = plan(geo(new SphereGeometry(15, 64, 48), [0, 0, 15])).inside!.grid!
assert.equal(lowSpots(ball).length, 1)
near(lowSpots(ball)[0]![2], 2, 0.6, 'ball low spot')
console.log('ok a ball has one lowest point')
