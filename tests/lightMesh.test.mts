import assert from 'node:assert/strict'
import { lightMesh, type LightMesh } from '../src/engine/three/lightMesh.ts'

function build(pos: Float32Array, index: Uint32Array | null, target?: number): LightMesh {
  const job = lightMesh(pos, index, target)
  for (;;) {
    const r = job.next()
    if (r.done) return r.value
  }
}
function volume(p: ArrayLike<number>, idx: ArrayLike<number>) {
  let v = 0
  for (let i = 0; i < idx.length; i += 3) {
    const [a, b, c] = [idx[i]! * 3, idx[i + 1]! * 3, idx[i + 2]! * 3]
    v += (p[a]! * (p[b + 1]! * p[c + 2]! - p[b + 2]! * p[c + 1]!) - p[a + 1]! * (p[b]! * p[c + 2]! - p[b + 2]! * p[c]!) + p[a + 2]! * (p[b]! * p[c + 1]! - p[b + 1]! * p[c]!)) / 6
  }
  return v
}
// A ball of radius 20 with n x 2n faces.
function ball(n: number) {
  const pos: number[] = []
  const at = (i: number, j: number) => {
    const t = (Math.PI * i) / n
    const f = (Math.PI * (j % (2 * n))) / n
    return [20 * Math.sin(t) * Math.cos(f), 20 * Math.sin(t) * Math.sin(f), 20 * Math.cos(t)]
  }
  for (let i = 0; i < n; i++) for (let j = 0; j < 2 * n; j++) {
    const [a, b, c, d] = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)]
    pos.push(...a, ...b, ...c, ...a, ...c, ...d)
  }
  return new Float32Array(pos)
}

const big = ball(400)
const l = build(big, null, 40_000)
const real = (4 / 3) * Math.PI * 8000
assert.ok(l.index.length / 3 < 60_000 && l.index.length / 3 > 15_000, `${l.index.length / 3} triangles`)
assert.ok(Math.abs(volume(l.position, l.index) / real - 1) < 0.02, 'keeps its volume')
for (let i = 0; i < l.position.length; i += 3) {
  const r = Math.hypot(l.position[i]!, l.position[i + 1]!, l.position[i + 2]!)
  assert.ok(r > 19.5 && r < 20.01)
  const out = (l.position[i]! * l.normal[i]! + l.position[i + 1]! * l.normal[i + 1]! + l.position[i + 2]! * l.normal[i + 2]!) / r
  assert.ok(out > 0.7, `faces out ${out}`)
}
console.log('ok a big ball becomes a light one of the same shape')

// Closed stays closed: each edge is used as often one way as the other.
const spot = new Map<string, number>()
const pid = (v: number) => {
  const k = `${l.position[v * 3]},${l.position[v * 3 + 1]},${l.position[v * 3 + 2]}`
  if (!spot.has(k)) spot.set(k, spot.size)
  return spot.get(k)!
}
const edges = new Map<string, number>()
for (let i = 0; i < l.index.length; i += 3) for (let k = 0; k < 3; k++) {
  const a = pid(l.index[i + k]!), b = pid(l.index[i + ((k + 1) % 3)]!)
  const key = a < b ? `${a}-${b}` : `${b}-${a}`
  edges.set(key, (edges.get(key) ?? 0) + (a < b ? 1 : -1))
}
assert.ok([...edges.values()].every((n) => n === 0))
console.log('ok no holes appear')

const cube = new Float32Array([0,0,0, 9,0,0, 9,9,0, 0,9,0, 0,0,9, 9,0,9, 9,9,9, 0,9,9])
const ci = new Uint32Array([0,2,1, 0,3,2, 4,5,6, 4,6,7, 0,1,5, 0,5,4, 1,2,6, 1,6,5, 2,3,7, 2,7,6, 3,0,4, 3,4,7])
const c = build(cube, ci)
assert.equal(c.index.length, 36)
assert.equal(Math.round(volume(c.position, c.index)), 729)
for (let i = 0; i < c.normal.length; i += 3) assert.ok(Math.max(...[0, 1, 2].map((k) => Math.abs(c.normal[i + k]!))) > 0.999)
console.log('ok a cube keeps its corners and flat sides')
