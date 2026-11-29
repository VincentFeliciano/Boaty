// Run with: node tests/project.test.mts — the 3MF project sent to the slicer, layer actions and
// variable layer heights.
import assert from 'node:assert/strict'
import { inflateRawSync } from 'node:zlib'
import { buildProject3mf, paintCode, validObjects, wantsPaintedSupportOnly, maxFilament, bedPolygon } from '../electron/slicing/threemf.ts'
import { applyLayerActions, layerActionGcode, validLayerActions } from '../electron/slicing/presets.ts'
import { adaptiveLayers } from '../src/engine/geometry/adaptive.ts'
import { flowSquares, pressureAdvanceTower, retractionTowers, temperatureTower } from '../src/engine/geometry/calibration.ts'

let passed = 0
function test(name: string, fn: () => void) {
  fn()
  passed++
  console.log(`ok - ${name}`)
}

/** Reads every entry of a ZIP Boaty wrote (deflated, no data descriptors). */
function unzip(buf: Buffer): Record<string, string> {
  const out: Record<string, string> = {}
  let p = 0
  while (buf.readUInt32LE(p) === 0x04034b50) {
    const size = buf.readUInt32LE(p + 18)
    const nameLen = buf.readUInt16LE(p + 26)
    const extra = buf.readUInt16LE(p + 28)
    const name = buf.subarray(p + 30, p + 30 + nameLen).toString('utf8')
    const data = buf.subarray(p + 30 + nameLen + extra, p + 30 + nameLen + extra + size)
    out[name] = inflateRawSync(data).toString('utf8')
    p += 30 + nameLen + extra + size
  }
  return out
}

function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
  const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]]
  return new Float32Array(f.flatMap((t) => t.flatMap((i) => v[i]!)))
}

test('paint codes match the engine for whole triangles', () => {
  assert.equal(paintCode(0), '')
  assert.equal(paintCode(1), '4')
  assert.equal(paintCode(2), '8')
  assert.equal(paintCode(3), '0C')
  assert.equal(paintCode(4), '1C')
  assert.equal(paintCode(18), '0FC')
})

test('the project carries objects, paint, modifiers, settings and ranges', () => {
  const paint = new Uint8Array(12)
  paint[2] = 1
  paint[3] = 2
  const files = unzip(
    buildProject3mf(
      [
        {
          name: 'Cube & co',
          tris: box(-10, -10, 0, 10, 10, 20),
          paint: { supports: paint },
          settings: { wall_loops: '4', post_process: 'evil.exe', 'Bad Key': 'x' },
          modifiers: [{ name: 'Mod', kind: 'modifier', tris: box(-5, -5, 0, 5, 5, 5), settings: { sparse_infill_density: '80%' } }],
          ranges: [{ from: 0, to: 5, settings: { layer_height: '0.1' } }],
        },
        { name: 'Second', tris: box(20, 0, 0, 30, 10, 10) },
      ],
      [110, 110],
    ),
  )
  const model = files['3D/3dmodel.model']!
  assert.match(model, /Application">OrcaSlicer-/, 'written in the engine’s own layout')
  assert.match(model, /<item objectid="3" transform="1 0 0 0 1 0 0 0 1 110 110 0"/, 'first object centred on the bed')
  assert.match(model, /<item objectid="5" transform="1 0 0 0 1 0 0 0 1 135 115 0"/, 'second object keeps its place')
  assert.match(files['3D/Objects/object_1.model']!, /paint_supports="4"/)
  assert.match(files['3D/Objects/object_1.model']!, /paint_supports="8"/)
  const cfg = files['Metadata/model_settings.config']!
  assert.match(cfg, /key="wall_loops" value="4"/)
  assert.doesNotMatch(cfg, /post_process|Bad Key/, 'blocked and malformed keys are dropped')
  assert.match(cfg, /name" value="Cube &amp; co"/, 'names are escaped')
  assert.match(cfg, /subtype="modifier_part"/)
  assert.match(cfg, /key="sparse_infill_density" value="80%"/)
  assert.doesNotMatch(cfg, /<plate>/, 'no plate block (it would shift the plate)')
  assert.match(files['Metadata/layer_config_ranges.xml']!, /<object id="1">[\s\S]*min_z="0" max_z="5"[\s\S]*opt_key="layer_height">0.1</)
})

test('shared corners are written once, so the engine sees a closed mesh', () => {
  const obj = unzip(buildProject3mf([{ name: 'Cube', tris: box(0, 0, 0, 10, 10, 10) }], [0, 0]))['3D/Objects/object_1.model']!
  assert.equal((obj.match(/<vertex /g) ?? []).length, 8, 'a cube has 8 corners, not 36')
  assert.equal((obj.match(/<triangle /g) ?? []).length, 12)
  const edges = new Map<string, number>()
  for (const m of obj.matchAll(/v1="(\d+)" v2="(\d+)" v3="(\d+)"/g)) {
    const [a, b, c] = [m[1], m[2], m[3]].map(Number) as [number, number, number]
    for (const [u, v] of [[a, b], [b, c], [c, a]] as const) edges.set(`${Math.min(u, v)}-${Math.max(u, v)}`, (edges.get(`${Math.min(u, v)}-${Math.max(u, v)}`) ?? 0) + 1)
  }
  assert.ok([...edges.values()].every((n) => n === 2), 'every edge is shared by two triangles')
})

test('plates from the window are checked', () => {
  assert.equal(validObjects([]), null)
  assert.equal(validObjects([{ name: 'x', tris: new Float32Array(8) }]), null, 'not whole triangles')
  assert.equal(validObjects([{ name: 'x', tris: new Float32Array([NaN, 0, 0, 0, 0, 0, 0, 0, 0]) }]), null)
  const ok = validObjects([{ name: 'x', tris: box(0, 0, 0, 1, 1, 1), paint: { supports: new Uint8Array(3) }, modifiers: [{ name: 'm', kind: 'bogus' as never, tris: box(0, 0, 0, 1, 1, 1), settings: {} }] }])!
  assert.equal(ok.length, 1)
  assert.equal(ok[0]!.paint!.supports, undefined, 'paint of the wrong length is dropped')
  assert.equal(ok[0]!.modifiers!.length, 0, 'unknown modifier kinds are dropped')
})

test('painted supports with supports off print only where painted', () => {
  const p = new Uint8Array(12)
  p[0] = 1
  const objs = [{ name: 'a', tris: box(0, 0, 0, 1, 1, 1), paint: { supports: p } }]
  assert.equal(wantsPaintedSupportOnly(objs, { supports: 'off' }, true), true)
  assert.equal(wantsPaintedSupportOnly(objs, {}, false), true, 'preset has supports off')
  assert.equal(wantsPaintedSupportOnly(objs, {}, true), false, 'preset has supports on')
  assert.equal(wantsPaintedSupportOnly(objs, { supports: 'normal' }, false), false)
  p[0] = 2
  assert.equal(wantsPaintedSupportOnly(objs, { supports: 'off' }, false), false, 'only blockers painted')
  assert.equal(maxFilament({ name: 'a', tris: box(0, 0, 0, 1, 1, 1), paint: { color: new Uint8Array([0, 3, 1]) } }), 3)
  assert.deepEqual(bedPolygon({ printable_area: '0x0,220x0,220x220,0x220' }), [110, 110])
})

test('layer actions land before the right layer', () => {
  const g = ';start\n;LAYER_CHANGE\n;Z:0.2\nG1 X1\n;LAYER_CHANGE\n;Z:0.4\nG1 X2\n;LAYER_CHANGE\n;Z:0.6\nG1 X3\n'
  const acts = validLayerActions([
    { z: 0.4, kind: 'color', value: 'Red' },
    { z: 0.5, kind: 'pause' },
    { z: 0.6, kind: 'temp', value: '215' },
    { z: 0.6, kind: 'gcode', value: 'M117 hi\n\x07M118 x' },
    { z: -1, kind: 'pause' },
    { z: 1, kind: 'format c:' },
  ])
  assert.equal(acts.length, 4, 'bad heights and kinds are dropped')
  const r = applyLayerActions(g, acts, { gcode_flavor: 'klipper' })
  assert.equal(r.applied, 4)
  const lines = r.gcode.split('\n')
  const at = (s: string) => lines.findIndex((l) => l.includes(s))
  assert.ok(at('M600') < at(';Z:0.4') && at('M600') > at(';Z:0.2'))
  assert.ok(at('PAUSE') > at(';Z:0.4') && at('PAUSE') < at(';Z:0.6'), 'klipper pauses with PAUSE')
  assert.ok(at('M104 S215') < at(';Z:0.6'))
  assert.ok(r.gcode.includes('M117 hi\nM118 x'), 'control characters removed')
  assert.equal(layerActionGcode({ z: 1, kind: 'temp', value: '999' }, {}), '', 'silly temperatures are refused')
  assert.match(layerActionGcode({ z: 1, kind: 'pause' }, { machine_pause_gcode: 'M25' }), /\nM25$/, 'the printer’s own pause')
  assert.match(layerActionGcode({ z: 1, kind: 'pause' }, { machine_pause_gcode: 'M400\\nM601' }), /M400\nM601/)
})

test('variable layer height: thin layers on a dome, thick on walls', () => {
  // A cylinder wall 0–10 mm, then a 45° cone roof 10–20 mm.
  const tris: number[] = []
  const seg = 48
  for (let i = 0; i < seg; i++) {
    const a = (i / seg) * Math.PI * 2, b = ((i + 1) / seg) * Math.PI * 2
    const p = (r: number, ang: number, z: number) => [r * Math.cos(ang), r * Math.sin(ang), z]
    tris.push(...p(10, a, 0), ...p(10, b, 0), ...p(10, b, 10), ...p(10, a, 0), ...p(10, b, 10), ...p(10, a, 10))
    tris.push(...p(10, a, 10), ...p(10, b, 10), ...p(0, b, 20))
  }
  const bands = adaptiveLayers(new Float32Array(tris), 0.08, 0.28, 0.6)
  assert.ok(bands.length >= 2)
  const wall = bands.find((b) => b.from < 5)!
  const roof = bands.find((b) => b.to > 15)!
  assert.ok(wall.height > roof.height, `walls ${wall.height} thicker than roof ${roof.height}`)
  assert.ok(Math.abs(bands[bands.length - 1]!.to - 20) < 0.3, 'covers the whole height')
  const fast = adaptiveLayers(new Float32Array(tris), 0.08, 0.28, 0)
  const fine = adaptiveLayers(new Float32Array(tris), 0.08, 0.28, 1)
  const minOf = (b: typeof fast) => Math.min(...b.map((x) => x.height))
  assert.ok(minOf(fine) <= minOf(fast), 'more detail, thinner layers')
})

test('calibration prints: bands, squares and their actions', () => {
  const t = temperatureTower(220, 200, 5)
  assert.deepEqual(t.actions.map((a) => a.value), ['220', '215', '210', '205', '200'], 'hottest first')
  assert.ok(t.actions.every((a, i) => i === 0 || a.z > t.actions[i - 1]!.z))
  const f = flowSquares(0.9, 1.1, 0.05)
  assert.equal(f.parts.length, 5)
  assert.deepEqual(f.parts.map((p) => p.settings!.print_flow_ratio), ['0.9', '0.95', '1', '1.05', '1.1'])
  const r = retractionTowers(1, 3, 1)
  assert.deepEqual(r.actions.map((a) => [a.kind, a.value]), [['retract', '1'], ['retract', '2'], ['retract', '3']])
  const pa = pressureAdvanceTower(0, 0.04, 0.02)
  assert.equal(pa.parts[0]!.settings!.wall_loops, '1')
  assert.equal(pa.actions.length, 3)
})

test('retraction bands rescale retractions, wipes and un-retractions', () => {
  const g = [';LAYER_CHANGE', ';Z:0.2', 'G1 E-1 F2100', ';WIPE_START', 'G1 X1 Y1 E-.3', ';WIPE_END', 'G1 E1 F2100', ';LAYER_CHANGE', ';Z:5.2', 'G1 E-.7 F2100', ';WIPE_START', 'G1 X2 Y2 E-.3', ';WIPE_END', 'G1 E1 F2100', 'G1 X3 Y3 E.5', ''].join('\n')
  const cfg = { retraction_length: '1', use_relative_e_distances: '1' }
  const r = applyLayerActions(g, [{ z: 5, kind: 'retract', value: '3' }], cfg)
  assert.equal(r.applied, 1)
  const after = r.gcode.slice(r.gcode.indexOf(';Z:5.2'))
  const before = r.gcode.slice(0, r.gcode.indexOf(';Z:5.2'))
  assert.match(before, /G1 E-1 F2100/, 'lower layers untouched')
  assert.match(after, /G1 E-2.1 F2100/)
  assert.match(after, /G1 X2 Y2 E-0.9/)
  assert.match(after, /G1 E3 F2100/)
  assert.match(after, /G1 X3 Y3 E.5/, 'printing moves untouched')
  assert.equal(applyLayerActions(g, [{ z: 5, kind: 'retract', value: '3' }], { retraction_length: '1', use_relative_e_distances: '0' }).applied, 0, 'absolute E is left alone')
  assert.match(layerActionGcode({ z: 1, kind: 'pa', value: '0.04' }, { gcode_flavor: 'klipper' }), /SET_PRESSURE_ADVANCE ADVANCE=0.04/)
  assert.match(layerActionGcode({ z: 1, kind: 'pa', value: '0.04' }, { gcode_flavor: 'marlin2' }), /M900 K0.04/)
})

console.log(`\n${passed} project tests passed`)
