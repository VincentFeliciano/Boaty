// Run: node tests/multicolor.test.mts
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { colorProblem, colorSetup, countChanges, handSwapKeys, matchSlots, multicolorArgs, placeTower, slotsFor, slotsOf } from '../electron/slicing/multicolor.ts'
import { summarizeGcode } from '../electron/slicing/presets.ts'
import { filamentsUsed } from '../electron/slicing/threemf.ts'
import { ffMappings, ffSend, ffSlots } from '../electron/flashforge.ts'
import { parseGcode } from '../src/engine/gcode/parseGcode.ts'

let n = 0
const test = async (name: string, fn: () => void | Promise<void>) => {
  await fn()
  n++
  console.log(`ok ${name}`)
}

await test('printers are told apart by nozzles and filament unit', () => {
  const k = (r: Record<string, string>, name = 'X', mc = {}) => colorSetup(r, name, mc).kind
  assert.equal(k({ nozzle_diameter: '0.4,0.4,0.4,0.4', single_extruder_multi_material: '0' }), 'heads')
  assert.equal(k({ nozzle_diameter: '0.4,0.4', single_extruder_multi_material: '1' }), 'nozzles')
  assert.equal(k({ nozzle_diameter: '0.4', change_filament_gcode: 'M620' }), 'unit')
  assert.equal(k({ nozzle_diameter: '0.4' }, 'Flashforge AD5X 0.4 nozzle'), 'unit')
  assert.equal(k({ nozzle_diameter: '0.4' }, 'Anycubic Kobra 3 0.4 nozzle'), 'unit')
  assert.equal(k({ nozzle_diameter: '0.4' }, 'Anycubic Kobra 2 0.4 nozzle'), 'hand')
  assert.equal(k({ nozzle_diameter: '0.4' }), 'hand')
  assert.equal(k({ nozzle_diameter: '0.4' }, 'Voron', { swap: 'unit' }), 'unit')
  assert.equal(k({}), 'hand')
})
await test('more filaments than heads is refused with a reason', () => {
  const s = colorSetup({ nozzle_diameter: '0.4,0.4', single_extruder_multi_material: '0' }, 'J1')
  assert.equal(colorProblem(2, s), null)
  assert.match(colorProblem(3, s)!, /2 print heads/)
})
await test('slots are checked, and the first follows the main filament', () => {
  const s = slotsOf({ filament: 'PLA', slots: [{ filament: 'old', color: '#112233' }, { filament: 'PETG', color: 'red', nozzle: 99 }] })
  assert.deepEqual(s[0], { filament: 'PLA', color: '#112233' })
  assert.equal(s[1]!.filament, 'PETG')
  assert.match(s[1]!.color, /^#[0-9A-F]{6}$/)
  assert.equal(s[1]!.nozzle, undefined)
  assert.equal(slotsFor(s, 4).length, 4)
  assert.equal(slotsFor(s, 4)[3]!.filament, 'PLA')
})
await test('one filament adds nothing; several send colours, tower, purge and nozzles', () => {
  const two = slotsOf({ filament: 'PLA', slots: [{ filament: '', color: '#000000', nozzle: 2 }, { filament: '', color: '#FFFF00', nozzle: 1 }] })
  const dual = colorSetup({ nozzle_diameter: '0.4,0.4', single_extruder_multi_material: '1' }, 'H2D')
  assert.deepEqual(multicolorArgs(two.slice(0, 1), dual, {}), [])
  assert.deepEqual(multicolorArgs(two, dual, { purge: 200, nozzles: 'manual' }), ['--filament-colour=#000000;#FFFF00', '--enable-prime-tower=1', '--flush-multiplier=0.6,0.6', '--filament-map-mode=Manual', '--filament-map=2,1'])
  assert.ok(multicolorArgs(two, dual, { tower: false }).includes('--enable-prime-tower=0'))
  const hand = colorSetup({ nozzle_diameter: '0.4' }, 'Ender 3')
  assert.match(handSwapKeys(two, hand).change_filament_gcode!, /M600$/)
  assert.deepEqual(handSwapKeys(two, dual), {})
})
await test('the purge tower goes on the bed, clear of models and blocked corners', () => {
  const s = { printable_area: '0x0,220x0,220x220,0x220', bed_exclude_area: '0x0,18x0,18x28,0x28', prime_tower_width: '45', prime_volume: '45' }
  const o = { height: 40, layer: 0.2, filaments: 2, purge: 100 }
  const m = { x0: 80, y0: 80, x1: 140, y1: 140 }
  const t = placeTower(s, [m], o)!
  assert.ok(t.x >= 0 && t.x + 45 <= 220 && t.y >= 0 && t.y + 13 <= 220)
  assert.ok(t.x + 45 <= m.x0 || t.x >= m.x1 || t.y + 13 <= m.y0 || t.y >= m.y1)
  assert.equal(placeTower(s, [{ x0: 5, y0: 5, x1: 215, y1: 215 }], o), null)
  // A blocked frame around the bed (Kobra 3) leaves the middle usable.
  const f = placeTower({ ...s, bed_exclude_area: '0x0,220x0,220x220,0x220,0x5,5x5,5x215,215x215,215x5,0x5' }, [m], o)!
  assert.ok(f && f.x > 5 && f.y > 5)
  // Only where both nozzles reach.
  const h = placeTower({ ...s, printable_area: '0x0,350x0,350x320,0x320', extruder_printable_area: '0x0,325x0,325x320,0x320#25x0,350x0,350x320,25x320' }, [{ x0: 40, y0: 10, x1: 300, y1: 250 }], o)!
  assert.ok(h.x >= 25 && h.x + 45 <= 325)
})
await test('colours pair with slots of the same material, nearest colour first', () => {
  const slots = [{ id: 1, material: 'PLA', color: '#FFFFFF' }, { id: 2, material: 'PETG', color: '#000000' }, { id: 3, material: 'PLA', color: '#101010' }, { id: 4, material: 'PLA', color: '#FF0000', loaded: false }]
  assert.deepEqual(matchSlots([{ id: 0, material: 'PLA', color: '#000000' }, { id: 1, material: 'PLA', color: '#EEEEEE' }], slots), [{ tool: 0, slot: 3 }, { tool: 1, slot: 1 }])
  assert.deepEqual(matchSlots([{ id: 0, material: 'PLA-CF', color: '#000000' }, { id: 1, material: 'TPU', color: '#000000' }], slots), [{ tool: 0, slot: 3 }, { tool: 1, slot: null }])
})
await test('changes and purge tower share are counted, ignoring the printer’s own T codes', () => {
  const c = countChanges('M83\nT0\n;TYPE:Outer wall\nG1 X1 E3\nT1000\nT1\n;TYPE:Prime tower\nG1 X2 E1\nT1\nT255\nT0\n')
  assert.equal(c.changes, 2)
  assert.equal(c.towerShare, 0.25)
  assert.equal(countChanges('M600\nM600\n').changes, 2)
})
await test('filament totals add every filament up', () => {
  const s = summarizeGcode('; filament used [mm] = 400.5, 300\n; filament used [g] = 1.22, 1.16\n; filament_colour = #000000;#FFFF00\n; filament_type = PLA;PETG\n; filament_map = 2,1\n; nozzle_diameter = 0.4,0.4\n')
  assert.equal(s.filamentG, 2.38)
  assert.equal(s.filamentMm, 700.5)
  assert.deepEqual(s.filaments![1], { color: '#FFFF00', material: 'PETG', grams: 1.16, nozzle: 1 })
  const one = summarizeGcode('; filament used [mm] = 400.5\n; filament used [g] = 1.22\n; filament_colour = #000000\n; filament_type = PLA\n')
  assert.equal(one.filamentG, 1.22)
  assert.equal(one.filaments, undefined)
})
await test('the preview knows which filament prints each line', () => {
  const p = parseGcode('M83\n;LAYER_CHANGE\nG1 X1 Y0 Z0.2 E1\nT1\nG1 X2 Y0 E1\nT1000\nG1 X3 Y0 E1\n; Boaty: filament 3\nG1 X4 Y0 E1\n')
  assert.deepEqual([...p.toolOf], [0, 1, 1, 2])
})
await test('the number of filaments on a plate counts parts and paint', () => {
  const tris = new Float32Array(18)
  assert.equal(filamentsUsed([{ name: 'a', tris, paint: { color: new Uint8Array([0, 3]) } }, { name: 'b', tris, filament: 3 }]), 2)
})

let got: Record<string, string | string[] | undefined> = {}
const server = createServer((req, res) => {
  if (req.url === '/uploadGcode') got = req.headers
  req.resume().on('end', () =>
    res.end(JSON.stringify({ code: 0, message: 'Success', detail: { status: 'ready', pid: 56, name: 'AD5X', hasMatlStation: true, matlStationInfo: { slotCnt: 4, slotInfos: [{ slotId: 1, hasFilament: true, materialName: 'PLA', materialColor: '#ffffff' }, { slotId: 2, hasFilament: true, materialName: 'PLA', materialColor: '#000000' }, { slotId: 3, hasFilament: false, materialName: '', materialColor: '' }] } } })),
  )
})
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
const t = { name: 'AD5X', url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, serial: 'SN', checkCode: 'C' }
await test('AD5X: slots are read, and the colour map is sent the way the printer expects', async () => {
  const slots = (await ffSlots(t))!
  assert.deepEqual(slots.map((s) => [s.id, s.material, s.color, s.loaded]), [[1, 'PLA', '#FFFFFF', true], [2, 'PLA', '#000000', true], [3, '', '#FFFFFF', false]])
  const tools = [{ material: 'PLA', color: '#111111', grams: 1 }, { material: 'PLA', color: '#EEEEEE', grams: 1 }]
  const map = ffMappings(matchSlots(tools.map((f, id) => ({ id, ...f })), slots), tools, slots)
  await ffSend(t, 'two.gcode', Buffer.from('T0\n'), true, 5000, map)
  assert.equal(got.usematlstation, 'true')
  assert.equal(got.gcodetoolcnt, '2')
  assert.deepEqual(JSON.parse(Buffer.from(String(got.materialmappings), 'base64').toString()), [
    { toolId: 0, slotId: 2, materialName: 'PLA', toolMaterialColor: '#111111', slotMaterialColor: '#000000' },
    { toolId: 1, slotId: 1, materialName: 'PLA', toolMaterialColor: '#EEEEEE', slotMaterialColor: '#FFFFFF' },
  ])
  assert.throws(() => ffMappings([{ tool: 0, slot: 3 }], tools, slots), /loaded slot/)
})
await test('AD5X: one colour is sent exactly as before', async () => {
  await ffSend(t, 'one.gcode', Buffer.from('G28\n'), true, 5000)
  assert.equal(got.usematlstation, 'false')
  assert.equal(got.gcodetoolcnt, '0')
  assert.equal(got.materialmappings, 'W10=')
})
server.close()
console.log(`${n} multicolour tests passed`)
