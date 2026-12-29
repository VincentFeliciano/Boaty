// Run with: node tests/imageModel.test.mts
import assert from 'node:assert/strict'
import { BoxGeometry } from 'three'
import { overhangHeat, rampColor, thicknessHeat } from '../src/engine/geometry/heatmap.ts'
import { imageOutlines, rasterFromRGBA, reliefGrid, reliefSolid, type Raster } from '../src/engine/geometry/image.ts'

let passed = 0
function test(name: string, fn: () => void) {
  fn()
  passed++
  console.log(`ok  ${name}`)
}

const box = (x: number, y: number, z: number, at: [number, number, number] = [0, 0, z / 2]) => {
  const g = new BoxGeometry(x, y, z).toNonIndexed()
  g.translate(...at)
  return new Float32Array(g.getAttribute('position').array)
}
const volume = (p: Float32Array) => {
  let v = 0
  for (let o = 0; o < p.length; o += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = [p[o]!, p[o + 1]!, p[o + 2]!, p[o + 3]!, p[o + 4]!, p[o + 5]!, p[o + 6]!, p[o + 7]!, p[o + 8]!]
    v += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6
  }
  return v
}
/** Every edge used exactly twice, once each way: closed and consistently wound. */
const watertight = (p: Float32Array) => {
  const key = (o: number) => `${p[o]!.toFixed(4)},${p[o + 1]!.toFixed(4)},${p[o + 2]!.toFixed(4)}`
  const edges = new Map<string, number>()
  for (let o = 0; o < p.length; o += 9) {
    const v = [key(o), key(o + 3), key(o + 6)]
    for (let k = 0; k < 3; k++) {
      const e = `${v[k]}|${v[(k + 1) % 3]}`
      edges.set(e, (edges.get(e) ?? 0) + 1)
    }
  }
  for (const [e, n] of edges) {
    const [a, b] = e.split('|')
    if (n !== 1 || edges.get(`${b}|${a}`) !== 1) return false
  }
  return true
}
const flat = (w: number, h: number, g: (x: number, y: number) => number, a: (x: number, y: number) => number = () => 255): Raster => {
  const rgba = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      rgba[i] = rgba[i + 1] = rgba[i + 2] = g(x, y)
      rgba[i + 3] = a(x, y)
    }
  return rasterFromRGBA(rgba, w, h)
}

test('overhangs: a cube on the plate has none; lifted, its floor is a flat ceiling', () => {
  const onPlate = overhangHeat(box(10, 10, 10))
  assert.equal(onPlate.positions.length, 0)
  assert.equal(onPlate.problemPct, 0)
  const lifted = overhangHeat(new Float32Array([...box(10, 10, 10), ...box(2, 2, 2, [20, 0, 6])]))
  assert.equal(lifted.positions.length / 9, 2, 'the small cube’s two bottom triangles')
  assert.ok(Math.abs(lifted.worst - 90) < 1e-3)
  assert.ok(lifted.problemPct > 0)
})

test('wall thickness: a 10 mm cube is 10 mm through; a 0.5 mm plate is flagged thin', () => {
  const cube = thicknessHeat(box(10, 10, 10), 0.8)
  assert.equal(cube.values.length, 12)
  for (const v of cube.values) assert.ok(Math.abs(v - 10) < 1e-3, `${v}`)
  assert.equal(cube.problemPct, 0)
  const plate = thicknessHeat(box(20, 20, 0.5), 0.8)
  assert.ok(plate.problemPct > 90, `${plate.problemPct}`)
  assert.ok(Math.abs(plate.worst - 0.5) < 1e-3)
  assert.deepEqual(rampColor(1), [1, 0.12, 0.12])
})

test('a lithophane is a closed solid whose thickness follows darkness', () => {
  const grey = flat(40, 20, () => 128)
  const o = { mode: 'lithophane' as const, widthMm: 20, minMm: 0.8, maxMm: 3, border: 0, step: 0.5 }
  const tris = reliefSolid(grey, o)
  assert.ok(watertight(tris), 'watertight')
  const t = 0.8 + (1 - 128 / 255) * 2.2
  // 20 × 10 mm at that thickness.
  assert.ok(Math.abs(volume(tris) - 200 * t) < 1, `volume ${volume(tris)} vs ${200 * t}`)
  let minZ = Infinity
  for (let i = 2; i < tris.length; i += 3) minZ = Math.min(minZ, tris[i]!)
  assert.equal(minZ, 0, 'flat on the plate')
  // Black is thickest, white thinnest.
  const half = reliefSolid(flat(40, 20, (x) => (x < 20 ? 0 : 255)), o)
  assert.ok(Math.abs(volume(half) - (100 * 3 + 100 * 0.8)) < 6, `${volume(half)}`)
})

test('a lithophane reads the right way round from its raised side', () => {
  // Only the picture's top left corner is dark: the thick corner is at -X, +Y seen from above.
  const tris = reliefSolid(flat(40, 20, (x, y) => (x < 10 && y < 8 ? 0 : 255)), { mode: 'lithophane', widthMm: 20, minMm: 0.8, maxMm: 3, border: 0, step: 0.5 })
  let n = 0
  for (let i = 0; i < tris.length; i += 3)
    if (tris[i + 2]! > 2.9) {
      n++
      assert.ok(tris[i]! < -4 && tris[i + 1]! > 0, `${tris[i]}, ${tris[i + 1]}`)
    }
  assert.ok(n > 0)
})

test('a relief raises the bright parts, and a frame comes out at full thickness', () => {
  const white = flat(20, 20, () => 255)
  const r = reliefSolid(white, { mode: 'relief', widthMm: 10, minMm: 1, maxMm: 2, border: 0, step: 0.5 })
  assert.ok(Math.abs(volume(r) - 100 * 2) < 0.5)
  const framed = reliefSolid(flat(20, 20, () => 255), { mode: 'lithophane', widthMm: 10, minMm: 1, maxMm: 2, border: 2, step: 0.5 })
  assert.ok(watertight(framed))
  // Outer 14 × 14 at 2 mm, minus the 10 × 10 middle that is only 1 mm.
  // (the middle's edge slopes up over half a step each side)
  assert.ok(Math.abs(volume(framed) - (196 * 2 - 10.5 * 10.5)) < 1, `${volume(framed)}`)
  const g = reliefGrid(1000, 500, { widthMm: 300, step: 0.2, maxSamples: 600, border: 0 })
  assert.ok(g.nx <= 601, 'samples are capped on big prints')
})

test('a dark square on white traces to one square outline of the right size', () => {
  const r = flat(40, 40, (x, y) => (x >= 10 && x < 30 && y >= 10 && y < 30 ? 0 : 255))
  const loops = imageOutlines(r, { heightMm: 40 })
  assert.equal(loops.length, 1)
  let area = 0
  const l = loops[0]!
  for (let i = 0; i < l.length; i++) area += l[i]![0] * l[(i + 1) % l.length]![1] - l[(i + 1) % l.length]![0] * l[i]![1]
  assert.ok(Math.abs(Math.abs(area / 2) - 400) < 25, `area ${area / 2}`)
  // A logo on a clear background is traced by its opacity, whatever its colour.
  const logo = flat(40, 40, () => 255, (x, y) => (Math.hypot(x - 20, y - 20) < 10 ? 255 : 0))
  const ring = imageOutlines(logo, { heightMm: 40 })
  assert.equal(ring.length, 1)
  assert.equal(imageOutlines(r, { heightMm: 40, invert: true }).length, 2, 'inverted: the white around it, with a square hole')
})

console.log(`${passed} image and heatmap tests passed`)
