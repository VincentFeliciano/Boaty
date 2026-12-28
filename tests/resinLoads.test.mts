// Run with: node tests/resinLoads.test.mts
// Supports hold what pulls on them, start at the lowest point, and waste nothing.
import assert from 'node:assert/strict'
import { BoxGeometry, BufferGeometry, ConeGeometry, CylinderGeometry, Euler, ExtrudeGeometry, Shape, Matrix4, SphereGeometry, Vector3 } from 'three'
import { BIG_PREVIEW, setGooPreviews, SMALL_PREVIEW } from '../src/engine/resin/goo.ts'
import { buckleRadius, discPull, liftSpeedFor, PEEL, plainPull, SAFETY, sections, SUCTION, tipLoads } from '../src/engine/resin/loads.ts'
import { sliceSupported } from '../src/engine/resin/pipeline.ts'
import { DEFAULT_RESIN, type ResinPrinter } from '../src/engine/resin/printers.ts'
import { DEFAULT_SUPPORTS, SUPPORT_PRESETS } from '../src/engine/resin/supports.ts'

const printer: ResinPrinter = { id: 't', name: 'Test', resX: 1200, resY: 1200, sizeX: 120, sizeY: 120, sizeZ: 200 }
const settings = { ...DEFAULT_RESIN, layerHeight: 0.1, antialias: false }
const solid = (g: BufferGeometry, x = 0, y = 0) => {
  const n = g.index ? g.toNonIndexed() : g
  n.rotateX(x)
  n.rotateY(y)
  n.computeBoundingBox()
  n.translate(0, 0, -n.boundingBox!.min.z)
  return new Float32Array(n.getAttribute('position').array)
}
const near = (a: number, b: number, by: number, what: string) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a} not near ${b}`)

// Cross-sections add up to the volume, weight and middle.
{
  const s = sections(solid(new BoxGeometry(20, 10, 30)))
  for (const k of s) near(k.area, 200, 0.01, 'area')
  near(s.at(-1)!.weight, 6000 * 0.0012 * 0.00981, 1e-4, 'weight')
  const tilted = solid(new CylinderGeometry(8, 8, 40, 64), 0.6, 0.4)
  const t = sections(tilted)
  const step = t[1]!.z - t[0]!.z
  near(t.reduce((v, k) => v + k.area * step, 0), Math.PI * 64 * 40, 120, 'tilted volume')
  assert.ok(t.every((k) => Number.isFinite(k.x) && Number.isFinite(k.y)))
}
// The shape decides the pull, not only the area: suction grows with the width of solid patches.
{
  const R = Math.PI / 2
  const mid = (p: Float32Array) => {
    const s = sections(p)
    return s[Math.floor(s.length / 2)]!
  }
  const disc = (r: number) => mid(solid(new CylinderGeometry(r, r, 10, 128), R))
  const d10 = disc(5), d20 = disc(10), d40 = disc(20)
  // A 10 mm disc pulls what the area alone always said.
  near(d10.pull! / plainPull(d10.area), 1, 0.06, '10 mm disc unchanged')
  // Twice as wide pulls much more per mm² (squeeze film), but never past the suction cap.
  assert.ok(d20.pull! / d20.area > 1.3 * (d10.pull! / d10.area), 'wider sucks harder')
  assert.ok(d40.pull! / d40.area > d20.pull! / d20.area)
  assert.ok(d40.pull! / d40.area < PEEL * (1 - SUCTION) + 0.05 + 1e-9, 'capped')
  // Same area, thin shape: little suction left.
  const strip = mid(solid(new BoxGeometry(1, 78.5, 10)))
  near(strip.area, d10.area, 1, 'same area')
  assert.ok(strip.pull! < 0.9 * d10.pull!, `strip ${strip.pull} vs disc ${d10.pull}`)
  assert.ok(strip.pull! >= plainPull(strip.area) * (1 - SUCTION) - 1e-9, 'sticking stays')
  // Pan et al.'s shapes, all 314 mm²: the thinner the shape (area / perimeter), the less it pulls,
  // about as measured (disc 6.16 N, triangle 5.45, star 4.9).
  const prism = (pts: [number, number][]) => {
    const sh = new Shape().moveTo(...pts[0]!)
    for (const q of pts.slice(1)) sh.lineTo(...q)
    const g = new ExtrudeGeometry(sh, { depth: 10, bevelEnabled: false })
    const s = mid(new Float32Array(g.getAttribute('position').array))
    return s.pull! * (314 / s.area)
  }
  const ring = (n: number, r: (i: number) => number) => Array.from({ length: n }, (_, i) => [r(i) * Math.cos((i / n) * 2 * Math.PI + Math.PI / 2), r(i) * Math.sin((i / n) * 2 * Math.PI + Math.PI / 2)] as [number, number])
  const tri = prism(ring(3, () => 15.57)), star = prism(ring(10, (i) => (i % 2 ? 0.42 : 1) * 16.85))
  near(tri / d20.pull!, 5.45 / 6.16, 0.04, 'triangle vs disc')
  near(star / d20.pull!, 4.9 / 6.16, 0.05, 'star vs disc')
  // A hole closed all round lifts like a sealed cup: a square ring pulls harder than a solid square
  // of the same area.
  const frame = new Shape().moveTo(-10, -10).lineTo(10, -10).lineTo(10, 10).lineTo(-10, 10).lineTo(-10, -10)
  frame.holes.push(new Shape().moveTo(-6, -6).lineTo(-6, 6).lineTo(6, 6).lineTo(6, -6).lineTo(-6, -6) as never)
  const fr = mid(new Float32Array(new ExtrudeGeometry(frame, { depth: 10, bevelEnabled: false }).getAttribute('position').array))
  const sq = mid(solid(new BoxGeometry(16, 16, 10)))
  near(fr.area, sq.area, 2, 'same area')
  assert.ok(fr.pull! > 1.1 * sq.pull!, `frame ${fr.pull} vs square ${sq.pull}`)
  // A solid square with a long thin arm: the area's middle is dragged towards the arm, but the
  // suction stays in the square, so the pull is centred closer to it.
  const flag = new Shape().moveTo(0, 0).lineTo(16, 0).lineTo(16, 7.5).lineTo(46, 7.5).lineTo(46, 8.5).lineTo(16, 8.5).lineTo(16, 16).lineTo(0, 16).lineTo(0, 0)
  const f = mid(solid(new ExtrudeGeometry(flag, { depth: 10, bevelEnabled: false })))
  assert.ok(f.px! < f.x - 0.5, `pull centred at x ${f.px}, area middle at x ${f.x}`)
  // Slabs made by hand (no shape) still pull by area, as before.
  const plain = tipLoads([{ x: 0, y: 0, z: 1, tr: 0.2 }], [{ z: 1, area: 100, x: 0, y: 0, weight: 0 }]).most[0]!
  near(plain, plainPull(100), 1e-9, 'area-only slab')
}
// Lift speed per layer: as fast as possible while pulling no harder than a disc of the set size.
{
  const R = Math.PI / 2
  const mid = (p: Float32Array) => {
    const s = sections(p)
    return s[Math.floor(s.length / 2)]!
  }
  // The disc formula agrees with the solved discs, capped or not.
  for (const r of [5, 10, 20, 40]) {
    const d = mid(solid(new CylinderGeometry(r, r, 10, 128), R))
    near(discPull(d.area) / d.pull!, 1, 0.04, `disc ${r}`)
  }
  const limit = 1000 // 10 cm²
  // Smaller than the limit: full speed.
  assert.equal(liftSpeedFor(discPull(500), limit, 120, 30), null)
  // A disc of 13 cm²: slowed, but not to the floor, and to exactly the pull of the limit.
  const v = liftSpeedFor(discPull(1300), limit, 120, 30)!
  assert.ok(v > 30 && v < 120, `speed ${v}`)
  const at = discPull(1300) * (0.1 + (0.9 * v) / 120)
  near(at, discPull(limit), 0.05 * discPull(limit), 'slowed to the limit')
  // A thin strip of the same area sucks far less: it lifts faster than the disc.
  const strip = mid(solid(new BoxGeometry(2, 650, 10)))
  const vs = liftSpeedFor(strip.pull!, limit, 120, 30)
  assert.ok(vs === null || vs > v, `strip ${vs} vs disc ${v}`)
  // Far past the limit: the slowest it may go.
  assert.equal(liftSpeedFor(discPull(50000), limit, 120, 30), 30)
}
// Four even tips share the pull, and a tip far from the middle carries more than one near it.
{
  const s = [{ z: 5, area: 400, x: 0, y: 0, weight: 0 }]
  const four = tipLoads([[-5, -5], [5, -5], [-5, 5], [5, 5]].map(([x, y]) => ({ x: x!, y: y!, z: 5, tr: 0.2 })), s).most
  for (const f of four) near(f, 1, 0.02, 'even share')
  const off = tipLoads([{ x: 0, y: 0, z: 1, tr: 0.2 }, { x: 4, y: 0, z: 1, tr: 0.2 }], [{ ...s[0]!, x: 3 }]).most
  assert.ok(off[1]! > off[0]!)
  assert.ok(buckleRadius(1, 20) > buckleRadius(1, 5))
}
// Heavy, awkward models: every tip keeps its margin, in every style.
const models = {
  'cube on a corner': solid(new BoxGeometry(40, 40, 40), Math.PI / 4, Math.atan(1 / Math.SQRT2)),
  'cone on its point': solid(new ConeGeometry(25, 50, 48), -Math.PI / 2),
  'big ball': solid(new SphereGeometry(25, 48, 32)),
  'leaning column': solid(new CylinderGeometry(12, 12, 90, 48), Math.PI / 2, 0.45),
}
for (const [name, p] of Object.entries(models)) {
  for (const style of ['pins', 'tree', 'organic'] as const)
    for (const preset of ['light', 'medium'] as const) {
      const r = sliceSupported({ printer, settings, softwareVersion: 't' }, p, { ...DEFAULT_SUPPORTS, ...SUPPORT_PRESETS[preset], enabled: true, style, lift: 8 })
      const s = r.support!
      console.log(`    ${name} ${style} ${preset}: ${s.count} supports, pull ${(s.load * 100).toFixed(0)}% of what they hold, ${(r.volumeMm3 / 1000).toFixed(1)} ml, ${r.islandCount} islands`)
      assert.equal(r.islandCount, 0, `${name} ${style}`)
      assert.ok(s.load > 0 && s.load * SAFETY < 1.1, `${name} ${style} ${preset} is too weak: ${s.load}`)
      // One holds the very lowest point, so the first layers are no island.
      let k = 2
      for (let i = 2; i < p.length; i += 3) if (p[i]! < p[k]! - 1e-4) k = i
      const low: number[] = []
      for (let i = 2; i < p.length; i += 3) if (p[i]! < p[k]! + 0.02) low.push(p[i - 2]!, p[i - 1]!)
      let near = Infinity
      for (let i = 0; i < s.contacts.length; i += 2) for (let q = 0; q < low.length; q += 2) near = Math.min(near, Math.hypot(s.contacts[i]! - low[q]!, s.contacts[i + 1]! - low[q + 1]!))
      assert.ok(near < 0.6, `${name} ${style}: lowest point is ${near} mm from a support`)
    }
}
// Tips sit on flat ground, clear of edges, so they snap off without taking the print with them.
{
  const R = new Matrix4().makeRotationFromEuler(new Euler(0.5, 0.4, 0))
  const g = new BoxGeometry(30, 20, 12).toNonIndexed().applyMatrix4(R)
  g.computeBoundingBox()
  const dz = -g.boundingBox!.min.z
  g.translate(0, 0, dz)
  const p = new Float32Array(g.getAttribute('position').array)
  const back = R.clone().invert()
  for (const style of ['pins', 'organic'] as const) {
    const r = sliceSupported({ printer, settings, softwareVersion: 't' }, p, { ...DEFAULT_SUPPORTS, enabled: true, style, lift: 6 })
    const s = r.support!
    assert.equal(r.islandCount, 0)
    const tip = DEFAULT_SUPPORTS.tip / 2
    let onEdge = 0
    for (let i = 0; i < s.contacts.length; i += 2) {
      const x = s.contacts[i]!, y = s.contacts[i + 1]!
      // A box is convex: the tip touches its lowest surface there.
      let z = Infinity
      for (let t = 0; t < p.length; t += 9) {
        const [ax, ay, az, bx, by, bz, cx, cy, cz] = p.subarray(t, t + 9) as unknown as number[]
        const d = (by! - cy!) * (ax! - cx!) + (cx! - bx!) * (ay! - cy!)
        if (Math.abs(d) < 1e-12) continue
        const l1 = ((by! - cy!) * (x - cx!) + (cx! - bx!) * (y - cy!)) / d, l2 = ((cy! - ay!) * (x - cx!) + (ax! - cx!) * (y - cy!)) / d
        if (l1 < 0 || l2 < 0 || l1 + l2 > 1) continue
        z = Math.min(z, l1 * az! + l2 * bz! + (1 - l1 - l2) * cz!)
      }
      const v = new Vector3(x, y, z - dz).applyMatrix4(back)
      const room = [15 - Math.abs(v.x), 10 - Math.abs(v.y), 6 - Math.abs(v.z)].sort((a, b) => a - b)[1]!
      if (room < tip + 0.3) onEdge++
    }
    console.log(`    tilted box ${style}: ${s.count} tips, ${onEdge} near an edge`)
    // Only the lowest corner, which has to be held.
    assert.ok(onEdge <= 1, `${style}: ${onEdge} tips on edges`)
  }
}
// Starter bump: a model that starts on a line or a point gets a small pip there; a flat base doesn't.
{
  const lying = (() => {
    const g = new CylinderGeometry(10, 10, 30, 48).toNonIndexed()
    g.rotateZ(Math.PI / 2)
    g.translate(0, 0, 10)
    return new Float32Array(g.getAttribute('position').array)
  })()
  const on = { ...DEFAULT_SUPPORTS, enabled: true, lift: 8 }
  const r = sliceSupported({ printer, settings, softwareVersion: 't' }, lying, on)
  const b = r.support!.starter!
  assert.ok(b, 'a round base lying down gets a starter bump')
  assert.ok(Math.abs(b.x) < 1 && Math.abs(b.y) < 1 && Math.abs(b.z + 0.6) < 0.05, JSON.stringify(b))
  assert.equal(r.islandCount, 0)
  const off = sliceSupported({ printer, settings, softwareVersion: 't' }, lying, { ...on, starter: false })
  assert.equal(off.support!.starter, null)
  // The pip itself: support solid running up into the model's bottom line.
  const sup = r.support!.supports
  let up = 0
  for (let i = 0; i < sup.length; i += 3) if (Math.hypot(sup[i]!, sup[i + 1]!) < 0.8) up = Math.max(up, sup[i + 2]!)
  assert.ok(up > 8.2, `pip reaches ${up}`)
  const flat = sliceSupported({ printer, settings, softwareVersion: 't' }, solid(new BoxGeometry(20, 20, 4)), on)
  assert.equal(flat.support!.starter, null, 'a flat base needs none')
  console.log('    starter bump: under the middle of a round base, none on a flat one')
}
// Holes and gaps stay clear: nothing in a hinge pin hole, where it would cure in for good.
{
  const flip = (g: BufferGeometry) => {
    const a = new Float32Array(g.toNonIndexed().getAttribute('position').array)
    for (let t = 0; t < a.length; t += 9) for (let k = 0; k < 3; k++) [a[t + 3 + k], a[t + 6 + k]] = [a[t + 6 + k]!, a[t + 3 + k]!]
    return a
  }
  const block = new BoxGeometry(40, 20, 16).toNonIndexed()
  block.translate(0, 0, 8)
  const bore = new CylinderGeometry(2, 2, 39.9, 32)
  bore.rotateZ(Math.PI / 2)
  bore.translate(0, 0, 8)
  const a = new Float32Array(block.getAttribute('position').array), b = flip(bore)
  const hinge = new Float32Array(a.length + b.length)
  hinge.set(a)
  hinge.set(b, a.length)
  const inBore = (sp: Float32Array) => {
    let n = 0
    for (let i = 0; i < sp.length; i += 4) if (Math.abs(sp[i + 1]!) < 2.2 && Math.abs(sp[i + 2]! - 8) < 2.2) n++
    return n
  }
  for (const style of ['pins', 'organic'] as const) {
    const on = { ...DEFAULT_SUPPORTS, enabled: true, style, lift: 6 }
    const before = sliceSupported({ printer, settings, softwareVersion: 't' }, hinge, { ...on, clearHoles: false })
    const after = sliceSupported({ printer, settings, softwareVersion: 't' }, hinge, on)
    assert.ok(inBore(before.support!.spots) > 0, 'without it the bore fills')
    assert.equal(inBore(after.support!.spots), 0, `${style}: supports in the pin hole`)
    assert.ok(after.support!.keptClear.length > 0)
    assert.equal(after.islandCount, 0)
  }
  console.log('    hinge pin hole kept clear')
}
// The support guide's rules: tiny ledges print on their own, long runs near 45° are held, and a wide
// model on a small base is pointed out.
{
  const at = (w: number, d: number, h: number, x: number, y: number, z: number) => {
    const g = new BoxGeometry(w, d, h).toNonIndexed()
    g.translate(x, y, z + h / 2)
    return new Float32Array(g.getAttribute('position').array)
  }
  const join = (...a: Float32Array[]) => {
    const o = new Float32Array(a.reduce((n, x) => n + x.length, 0))
    let k = 0
    for (const x of a) (o.set(x, k), (k += x.length))
    return o
  }
  // A standing sign with a 1 mm lip and a deep shelf.
  const sign = join(at(40, 4, 25, 0, 0, 0), at(30, 1.4, 2, 0, 2.3, 10), at(30, 8, 2, 0, 5.5, 18))
  const on = { ...DEFAULT_SUPPORTS, enabled: true, lift: 5 }
  const r = sliceSupported({ printer, settings, softwareVersion: 't' }, sign, on)
  const sp = r.support!.spots
  let lip = 0, shelf = 0
  for (let i = 0; i < sp.length; i += 4) {
    if (Math.abs(sp[i + 2]! - 10) < 0.3 && sp[i + 1]! > 2) lip++
    if (Math.abs(sp[i + 2]! - 18) < 0.3 && sp[i + 1]! > 2) shelf++
  }
  assert.equal(lip, 0, 'the 1 mm lip needs no supports')
  assert.ok(shelf >= 8, `the shelf is held (${shelf})`)
  assert.equal(r.islandCount, 0)
  // An upside-down wedge with 56° sides: held along its sides, not only under its narrow base.
  const wedge = (() => {
    const sh = new Shape()
    sh.moveTo(-5, 0)
    sh.lineTo(5, 0)
    sh.lineTo(25, 30)
    sh.lineTo(-25, 30)
    sh.closePath()
    const g = new ExtrudeGeometry(sh, { depth: 20, bevelEnabled: false })
    return solid(g, Math.PI / 2)
  })()
  const w = sliceSupported({ printer, settings, softwareVersion: 't' }, wedge, on)
  let high = 0
  for (let i = 0; i < w.support!.spots.length; i += 4) if (w.support!.spots[i + 2]! > 8) high++
  assert.ok(high > 10, `sides held (${high})`)
  assert.equal(w.islandCount, 0)
  // With a low angle limit it stands on its base alone, and that is pointed out.
  const steep = sliceSupported({ printer, settings, softwareVersion: 't' }, wedge, { ...on, angle: 25 })
  assert.equal(steep.support!.narrow, true)
  console.log(`    tiny lip left alone, shelf held by ${shelf}; wedge sides held by ${high}`)
}
// The printer's picture goes into the header without touching anything else.
{
  const r = sliceSupported({ printer, settings, softwareVersion: 't' }, models['cone on its point'], { ...DEFAULT_SUPPORTS, enabled: true })
  const header = r.parts[0]!
  const before = header.slice()
  const pic = (n: number) => new Uint8ClampedArray(n * n * 4).fill(255)
  setGooPreviews(header, pic(SMALL_PREVIEW), pic(BIG_PREVIEW))
  const from = 194, mid = from + SMALL_PREVIEW ** 2 * 2, to = mid + 2 + BIG_PREVIEW ** 2 * 2
  for (let i = 0; i < header.length; i++) {
    if (i >= from && i < to && i !== mid && i !== mid + 1) assert.equal(header[i], 255, `byte ${i}`)
    else assert.equal(header[i], before[i], `byte ${i}`)
  }
}
console.log('resin load tests passed')
