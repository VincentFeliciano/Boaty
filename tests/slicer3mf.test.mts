// Run: node tests/slicer3mf.test.mts
import assert from 'node:assert/strict'
import { strFromU8, strToU8, unzipSync, zipSync } from 'three/examples/jsm/libs/fflate.module.js'
import { readSlicer3mf } from '../src/engine/loaders/slicer3mf.ts'
import { cleanCodes, mapPaint, paintedPieces, paintStates, readPaint, writePaint } from '../src/engine/paintCode.ts'
import { buildProject3mf, filamentList, filamentsUsed, maxFilament, renumber, validObjects } from '../electron/slicing/threemf.ts'

let n = 0
const test = (name: string, fn: () => void) => {
  fn()
  n++
  console.log(`ok ${name}`)
}

const BOX = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [2, 3, 7], [2, 7, 6], [1, 2, 6], [1, 6, 5], [3, 0, 4], [3, 4, 7]]
const V = [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0], [0, 0, 10], [10, 0, 10], [10, 10, 10], [0, 10, 10]]
/** A 10 mm box; `extra` adds attributes to a triangle. */
const mesh = (extra: Record<number, string> = {}) =>
  `<mesh><vertices>${V.map((v) => `<vertex x="${v[0]}" y="${v[1]}" z="${v[2]}"/>`).join('')}</vertices><triangles>${BOX.map((t, i) => `<triangle v1="${t[0]}" v2="${t[1]}" v3="${t[2]}"${extra[i] ?? ''}/>`).join('')}</triangles></mesh>`
const model = (body: string, meta = '<metadata name="Application">BambuStudio-02.06.00.51</metadata>') => `<?xml version="1.0"?><model unit="millimeter" xmlns:p="x">${meta}${body}</model>`
const zip = (f: Record<string, string>) => zipSync(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, strToU8(v)])))
const md = (k: string, v: string | number) => `<metadata key="${k}" value="${v}"/>`

test('paint codes read, write and renumber', () => {
  for (const c of ['4', '8', '0C', '1C', 'EC', '0FC', '4882', '1C0C0C1C13']) {
    const t = readPaint(c)
    if (t !== null) assert.equal(writePaint(t), c)
  }
  assert.equal(readPaint('4'), 1)
  assert.equal(readPaint('8'), 2)
  assert.equal(readPaint('0C'), 3)
  assert.equal(readPaint('1C'), 4)
  assert.equal(readPaint('Z'), null)
  assert.equal(readPaint('3'), null, 'a split without its pieces')
})
test('a split triangle’s pieces cover it exactly, whichever side is split', () => {
  const a: [number, number, number] = [0, 0, 0], b: [number, number, number] = [4, 0, 0], c: [number, number, number] = [0, 3, 0]
  const area = (p: number[], q: number[], r: number[]) => Math.abs((q[0]! - p[0]!) * (r[1]! - p[1]!) - (q[1]! - p[1]!) * (r[0]! - p[0]!)) / 2
  for (const split of [1, 5, 9, 2, 6, 10, 3]) {
    const sides = split & 3
    let sum = 0
    let count = 0
    paintedPieces({ split, children: Array(sides + 1).fill(1) }, a, b, c, (_s, p, q, r) => ((sum += area(p, q, r)), count++))
    assert.equal(count, sides + 1)
    assert.ok(Math.abs(sum - 6) < 1e-9, `split ${split} covers ${sum}`)
  }
})

const PAINTED = writePaint({ split: 3, children: [2, 4, 0, 4] })
const bambu = () =>
  zip({
    '3D/3dmodel.model': model(
      `<resources><object id="3" type="model"><components><component p:path="/3D/Objects/a.model" objectid="1" transform="1 0 0 0 1 0 0 0 1 0 0 0"/><component p:path="/3D/Objects/a.model" objectid="2" transform="1 0 0 0 1 0 0 0 1 10 0 0"/><component p:path="/3D/Objects/a.model" objectid="5" transform="1 0 0 0 1 0 0 0 1 0 0 5"/></components></object></resources><build><item objectid="3" transform="2 0 0 0 2 0 0 0 2 100 50 0" printable="1"/><item objectid="3" transform="1 0 0 0 1 0 0 0 1 400 50 0" printable="1"/><item objectid="3" transform="1 0 0 0 1 0 0 0 1 900 50 0" printable="0"/></build>`,
    ),
    '3D/Objects/a.model': model(`<resources><object id="1" type="model">${mesh({ 2: ` paint_color="${PAINTED}"`, 3: ' paint_color="1C"', 4: ' paint_supports="4"' })}</object><object id="2" type="model">${mesh()}</object><object id="5" type="model">${mesh()}</object></resources><build/>`),
    'Metadata/model_settings.config': `<config><object id="3">${md('name', 'Cat &amp; hat')}${md('extruder', 2)}<part id="1" subtype="normal_part">${md('name', 'cat')}</part><part id="2" subtype="normal_part">${md('name', 'hat')}${md('extruder', 6)}</part><part id="5" subtype="modifier_part">${md('name', 'box')}${md('extruder', 4)}${md('post_process', 'bad.exe')}</part></object><plate>${md('plater_id', 1)}${md('plater_name', 'Big')}<model_instance>${md('object_id', 3)}${md('instance_id', 0)}</model_instance></plate><plate>${md('plater_id', 2)}${md('plater_name', '')}<model_instance>${md('object_id', 3)}${md('instance_id', 1)}</model_instance></plate></config>`,
    'Metadata/project_settings.config': JSON.stringify({ filament_colour: ['#111111', '#222222FF', '#333333', '#444444', '#555555', '#666666'], filament_type: ['PLA', 'PLA', 'PLA', 'PETG', 'PLA', 'PLA'] }),
  })

test('Bambu Studio: parts, paint, helper parts, plates and placement', () => {
  const r = readSlicer3mf(bambu())!
  assert.deepEqual(r.filaments, [{ color: '#222222', material: 'PLA' }, { color: '#444444', material: 'PETG' }, { color: '#666666', material: 'PLA' }])
  assert.deepEqual(r.plates.map((p) => [p.name, p.objects.length]), [['Big', 1], ['Plate 2', 1]])
  const o = r.plates[0]!.objects[0]!
  assert.equal(o.name, 'Cat & hat')
  assert.deepEqual(o.pieces.map((p) => [p.name, p.filament, p.count]), [['cat', 1, 12], ['hat', 3, 12]])
  assert.equal(o.paint.color![3], 2)
  assert.deepEqual(readPaint(o.codes.color![2]!), { split: 3, children: [1, 2, 0, 2] })
  assert.equal(o.paint.supports![4], 1)
  assert.deepEqual([...o.tris.slice(0, 3)], [100, 50, 0])
  assert.equal(Math.max(...o.tris.filter((_, i) => i % 3 === 0)), 140)
  assert.deepEqual(o.helpers.map((h) => [h.name, h.kind, h.filament]), [['box', 'modifier', 2]])
})
test('what is read goes back to the slicer unchanged', () => {
  const o = readSlicer3mf(bambu())!.plates[0]!.objects[0]!
  const objects = validObjects([{ name: o.name, tris: o.tris, pieces: o.pieces, paint: o.paint, codes: o.codes, modifiers: [{ name: 'box', kind: 'modifier', tris: o.helpers[0]!.tris, settings: { extruder: '2' } }] }])!
  assert.equal(maxFilament(objects[0]!), 3)
  assert.equal(filamentsUsed(objects), 3)
  const again = readSlicer3mf(new Uint8Array(buildProject3mf(objects, [0, 0])))!
  const p = again.plates[0]!.objects[0]!
  assert.deepEqual(p.pieces.map((x) => [x.filament, x.count]), [[1, 12], [3, 12]])
  assert.deepEqual(p.codes, o.codes)
  assert.deepEqual([...p.paint.color!], [...o.paint.color!])
  assert.deepEqual([...p.tris].map((v) => Math.round(v * 100)), [...o.tris].map((v) => Math.round(v * 100)))
})
test('a plate using filaments 2, 5 and 6 can be renumbered to fit four slots', () => {
  const tris = new Float32Array(36).fill(1)
  const o = { name: 'x', tris, pieces: [{ name: 'a', count: 2, filament: 2 }, { name: 'b', count: 2, filament: 6 }], paint: { color: new Uint8Array([0, 5, 0, 0]) }, codes: { color: { 3: writePaint({ split: 3, children: [5, 6, 0, 2] }) } }, modifiers: [{ name: 'm', kind: 'modifier' as const, tris, settings: { extruder: '6' } }] }
  const list = filamentList([o])
  assert.deepEqual(list, [2, 5, 6])
  const r = renumber([o], list)[0]!
  assert.deepEqual(r.pieces!.map((p) => p.filament), [1, 3])
  assert.equal(r.paint!.color![1], 2)
  assert.deepEqual(readPaint(r.codes!.color![3]!), { split: 3, children: [2, 3, 0, 1] })
  assert.equal(r.modifiers![0]!.settings.extruder, '3')
  assert.equal(o.paint.color[1], 5, 'the open plate is left as it was')
})
test('PrusaSlicer: volumes by triangle range, painted colours, its own colour list', () => {
  const r = readSlicer3mf(
    zip({
      '3D/3dmodel.model': model(`<resources><object id="1" type="model">${mesh({ 0: ' slic3rpe:mmu_segmentation="8"' })}</object></resources><build><item objectid="1" transform="1 0 0 0 1 0 0 0 1 5 5 0"/></build>`, ''),
      'Metadata/Slic3r_PE_model.config': `<config><object id="1" instances_count="1"><metadata type="object" key="name" value="Two"/><metadata type="object" key="extruder" value="1"/><volume firstid="0" lastid="5"><metadata type="volume" key="extruder" value="0"/></volume><volume firstid="6" lastid="11"><metadata type="volume" key="extruder" value="3"/></volume></object></config>`,
      'Metadata/Slic3r_PE.config': '; extruder_colour = "";#00FF00;""\n; filament_colour = #FF0000;#0000FF;#FFFFFF\n; filament_type = PLA;PLA;ABS\n',
    }),
  )!
  assert.deepEqual(r.filaments.map((f) => f.color), ['#FF0000', '#00FF00', '#FFFFFF'])
  const o = r.plates[0]!.objects[0]!
  assert.deepEqual(o.pieces.map((p) => [p.filament, p.count]), [[1, 6], [3, 6]])
  assert.equal(o.paint.color![0], 2)
})
test('standard 3MF colours become filaments', () => {
  const r = readSlicer3mf(zip({ '3D/3dmodel.model': model(`<resources><m:colorgroup id="9"><m:color color="#FF0000FF"/><m:color color="#00FF00FF"/></m:colorgroup><object id="1" pid="9" pindex="0" type="model">${mesh({ 5: ' pid="9" p1="1"' })}</object></resources><build><item objectid="1"/></build>`, '') }))!
  assert.deepEqual(r.filaments.map((f) => f.color), ['#FF0000', '#00FF00'])
  assert.equal(r.plates[0]!.objects[0]!.paint.color![5], 2)
})
test('plain files, Boaty’s own files and damaged ones open the usual way', () => {
  const one = `<resources><object id="1" type="model">${mesh()}</object></resources><build><item objectid="1"/></build>`
  assert.equal(readSlicer3mf(zip({ '3D/3dmodel.model': model(one, '') })), null)
  assert.equal(readSlicer3mf(zip({ '3D/3dmodel.model': model(one, '<metadata name="Application">Boaty</metadata>') })), null)
  assert.equal(readSlicer3mf(zip({ 'x.txt': 'hi' })), null)
  const f = unzipSync(bambu())
  f['Metadata/project_settings.config'] = strToU8('{oops')
  f['3D/Objects/a.model'] = strToU8(strFromU8(f['3D/Objects/a.model']!).replace(PAINTED, '3'))
  const r = readSlicer3mf(zipSync(f))!
  assert.equal(r.filaments.length, 3)
  assert.equal(r.plates[0]!.objects[0]!.codes.color, undefined)
})
test('paint codes from outside are checked', () => {
  assert.equal(cleanCodes({ color: { 99: '4', 1: 'zz', 2: '3' }, evil: { 0: '4' } }, 12), undefined)
  assert.deepEqual(cleanCodes({ color: { 1: '4' } }, 12), { color: { 1: '4' } })
  assert.deepEqual([...paintStates(mapPaint(readPaint(PAINTED)!, (s) => s + 1)).used].sort(), [3, 5])
})
console.log(`${n} slicer 3MF tests passed`)
