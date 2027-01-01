import assert from 'node:assert/strict'
import { TorusKnotGeometry } from 'three'
import { packMesh } from '../src/engine/three/packMesh.ts'

const g = new TorusKnotGeometry(20, 6, 400, 60).toNonIndexed()
const p = new Float32Array(g.getAttribute('position').array), n = new Float32Array(g.getAttribute('normal').array)
const shape = (at: (c: number) => number[], corners: number) => {
  const out: string[] = []
  for (let c = 0; c < corners; c += 3) {
    const t = [at(c), at(c + 1), at(c + 2)].map((q) => q.map((v) => v.toFixed(3)).join())
    // The same triangle whichever corner it starts from, but not turned over.
    const k = t.indexOf([...t].sort()[0]!)
    out.push([t[k], t[(k + 1) % 3], t[(k + 2) % 3]].join(' '))
  }
  return out.sort()
}
for (const normal of [null, n]) {
  const r = packMesh(p, normal)
  assert.equal(r.index.length, p.length / 3)
  assert.ok(r.position.length < p.length / 5, `${r.position.length / 3} points of ${p.length / 3}`)
  assert.deepEqual(shape((c) => [...r.position.slice(r.index[c]! * 3, r.index[c]! * 3 + 3)], r.index.length), shape((c) => [...p.slice(c * 3, c * 3 + 3)], p.length / 3))
  // How many points a card with room for 24 works out per triangle.
  const recent: number[] = []
  let made = 0
  for (const i of r.index) if (!recent.includes(i)) (made++, recent.push(i), recent.length > 24 && recent.shift())
  assert.ok(made / (r.index.length / 3) < 1.3, `${(made / (r.index.length / 3)).toFixed(2)} points per triangle`)
  console.log(`ok packed ${normal ? 'smooth' : 'flat'} mesh has the same triangles, ${(made / (r.index.length / 3)).toFixed(2)} points worked out per triangle instead of 3`)
}
