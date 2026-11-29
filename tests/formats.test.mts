// Run with: node tests/formats.test.mts
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { unzipSync, strFromU8, strToU8, zipSync } from 'three/examples/jsm/libs/fflate.module.js'
import { worldPositions, write3mf } from '../src/engine/exporters/threemf.ts'
import { threeMfUnitScale, withoutDisplayProperties } from '../src/engine/loaders/threemfFixes.ts'
import { plyTristripIndices, stripsToTriangles } from '../src/engine/loaders/plyStrips.ts'

let passed = 0
function test(name: string, fn: () => void) {
  try {
    fn()
    passed++
    console.log(`ok  ${name}`)
  } catch (err) {
    console.error(`FAIL ${name}`)
    throw err
  }
}

const box = (x: number) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10))
  m.position.x = x
  return m
}

test('3MF keeps each part, welds vertices and stores colours', () => {
  const a = box(0)
  const b = box(30)
  const data = write3mf([
    { name: 'Left <A>', positions: worldPositions(a) },
    { name: 'Right', positions: worldPositions(b), color: '#ff8800' },
  ], 'Two boxes')
  const files = unzipSync(data)
  assert.ok(files['[Content_Types].xml'] && files['_rels/.rels'])
  const xml = strFromU8(files['3D/3dmodel.model']!)
  assert.match(xml, /unit="millimeter"/)
  assert.equal((xml.match(/<object /g) ?? []).length, 2)
  assert.equal((xml.match(/<item /g) ?? []).length, 2)
  // A box is 8 corners and 12 triangles once welded.
  const first = xml.split('<object ')[1]!
  assert.equal((first.match(/<vertex /g) ?? []).length, 8)
  assert.equal((first.match(/<triangle /g) ?? []).length, 12)
  assert.match(xml, /name="Left &lt;A&gt;"/)
  assert.match(xml, /displaycolor="#FF8800"/)
  assert.match(xml, /<metadata name="Title">Two boxes<\/metadata>/)
  // Moved part keeps its position.
  assert.match(xml.split('<object ')[2]!, /x="35"/)
})

test('a mirrored part is written the right way out', () => {
  const m = box(0)
  m.scale.x = -1
  const p = worldPositions(m)
  let v = 0
  for (let o = 0; o < p.length; o += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = p.subarray(o, o + 9)
    v += (ax! * (by! * cz! - bz! * cy!) - ay! * (bx! * cz! - bz! * cx!) + az! * (bx! * cy! - by! * cx!)) / 6
  }
  assert.ok(Math.abs(v - 1000) < 1e-3, `volume ${v}`)
})

test('an empty plate is refused', () => {
  assert.throws(() => write3mf([{ name: 'x', positions: new Float32Array(0) }]))
})

test('3MF units: files saved in other units are scaled to millimetres', () => {
  const pkg = (unit: string | null, path = '3D/3dmodel.model') =>
    zipSync({
      '_rels/.rels': strToU8(`<Relationships><Relationship Target="/${path}" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`),
      [path]: strToU8(`<?xml version="1.0"?><model ${unit ? `unit="${unit}" ` : ''}xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources/></model>`),
    })
  assert.equal(threeMfUnitScale(pkg('centimeter')), 10)
  assert.equal(threeMfUnitScale(pkg('inch')), 25.4)
  assert.equal(threeMfUnitScale(pkg('micron')), 0.001)
  assert.equal(threeMfUnitScale(pkg('millimeter')), 1)
  assert.equal(threeMfUnitScale(pkg(null)), 1, 'no unit means millimetres')
  assert.equal(threeMfUnitScale(pkg('meter', '3D/other.model')), 1000, 'the main part is found through the relationships')
  assert.equal(threeMfUnitScale(new Uint8Array([1, 2, 3])), 1, 'not a ZIP')
})

test('3MF display properties can be dropped, keeping the shape', () => {
  const src = zipSync({ '3D/3dmodel.model': strToU8('<model><basematerials id="1"><base name="Metal" displaycolor="#C0C0C0" displaypropertiesid="9" /></basematerials><vertex x="1"/><m:pbmetallicdisplayproperties id="9"><ms:pbmetallic name="MetalProp" metallicness="1" roughness="0.2" /></m:pbmetallicdisplayproperties></model>') })
  const out = strFromU8(unzipSync(withoutDisplayProperties(src))['3D/3dmodel.model']!)
  assert.doesNotMatch(out, /displaypropertiesid|pbmetallic/)
  assert.match(out, /displaycolor="#C0C0C0"/)
  assert.match(out, /<vertex x="1"\/>/)
})

test('PLY tristrips become triangles (ASCII and binary)', () => {
  // A strip 0 1 2 3, a restart, then 4 5 6: three triangles, the second wound the other way.
  assert.deepEqual(stripsToTriangles([0, 1, 2, 3, -1, 4, 5, 6]), [0, 1, 2, 2, 1, 3, 4, 5, 6])
  const header = (format: string) =>
    `ply\nformat ${format} 1.0\nelement vertex 7\nproperty float x\nproperty float y\nproperty float z\nelement tristrips 1\nproperty list int int vertex_indices\nend_header\n`
  const ascii = header('ascii') + Array.from({ length: 7 }, (_, i) => `${i} 0 0`).join('\n') + '\n8 0 1 2 3 -1 4 5 6\n'
  assert.deepEqual(plyTristripIndices(strToU8(ascii)), [0, 1, 2, 2, 1, 3, 4, 5, 6])
  const head = strToU8(header('binary_little_endian'))
  const body = new DataView(new ArrayBuffer(7 * 12 + 4 + 8 * 4))
  const strip = [0, 1, 2, 3, -1, 4, 5, 6]
  body.setInt32(7 * 12, strip.length, true)
  strip.forEach((v, i) => body.setInt32(7 * 12 + 4 + i * 4, v, true))
  const bin = new Uint8Array(head.length + body.byteLength)
  bin.set(head)
  bin.set(new Uint8Array(body.buffer), head.length)
  assert.deepEqual(plyTristripIndices(bin), [0, 1, 2, 2, 1, 3, 4, 5, 6])
  assert.equal(plyTristripIndices(strToU8(header('ascii').replace('tristrips', 'face'))), null, 'face lists are left to three.js')
})

console.log(`\n${passed} format tests passed`)
