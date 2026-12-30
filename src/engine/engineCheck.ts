// Tries an engine file before it is allowed to do real work: small models through every fast path,
// each compared with Boaty's original code. Anything different, and the engine is refused.
import { DEFAULT_SUPPORTS } from './resin/supports.ts'
import { sliceSupported } from './resin/pipeline.ts'
import { DEFAULT_RESIN } from './resin/printers.ts'
import { rankResin } from './resin/orient.ts'
import { rankResin as fastRank } from './resin/orientFast.ts'
import { checkPrintability } from './geometry/printCheck.ts'
import { checkPrintability as fastCheck } from './geometry/printCheckFast.ts'
import { repairMesh } from './geometry/repair.ts'
import { repairMesh as fastRepair } from './geometry/repairFast.ts'

/** A lumpy ball with a bump that hangs in the air, `n` rings, with holes when `broken`. */
function lump(n: number, broken: boolean) {
  const out: number[] = []
  const at = (i: number, j: number) => {
    const u = ((i % n) / n) * 2 * Math.PI, v = (j / n) * Math.PI
    const b = 1 + 0.22 * Math.sin(5 * u + 3 * v) * Math.sin(v) + 0.13 * Math.sin(9 * u) * Math.sin(11 * v)
    return [7 * b * Math.sin(v) * Math.cos(u), 7 * b * Math.sin(v) * Math.sin(u), 11 - 11 * b * Math.cos(v)]
  }
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      if (broken && (i * 7 + j * 3) % 97 === 0) continue
      const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1)
      out.push(...a, ...b, ...c)
      if (broken && (i + j) % 41 === 0) out.push(...a, ...d, ...c)
      else out.push(...a, ...c, ...d)
    }
  return new Float32Array(out)
}

const same = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false
  if (ArrayBuffer.isView(a) && ArrayBuffer.isView(b)) {
    const x = a as Uint8Array, y = b as Uint8Array
    return x.length === y.length && x.every((v, i) => Object.is(v, y[i]))
  }
  const k = Object.keys(a), l = Object.keys(b)
  return k.length === l.length && k.every((key) => same((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]))
}

/** Throws, saying what differed, unless the engine in use answers just as the original does. */
export function checkEngine() {
  const whole = lump(40, false), broken = lump(40, true)
  const input = (positions: Float32Array) => ({ positions, bed: { x: 200, y: 120, z: 200 }, fileWarnings: [], isPointCloud: false })
  for (const m of [whole, broken]) {
    if (!same(checkPrintability(input(m)), fastCheck(input(m)))) throw new Error('It scans models differently from Boaty.')
    if (!same(repairMesh(m), fastRepair(m))) throw new Error('It repairs models differently from Boaty.')
  }
  const turn = { positions: whole, goal: 'balanced' as const, size: { x: 200, y: 120, z: 200 } }
  if (!same(rankResin(turn), fastRank(turn))) throw new Error('It turns models differently from Boaty.')
  const printer = { id: 'check', name: 'check', resX: 1600, resY: 1000, sizeX: 48, sizeY: 30, sizeZ: 80 }
  const job = { stl: null, printer, settings: { ...DEFAULT_RESIN, layerHeight: 0.1 }, softwareVersion: '', cups: true }
  for (const style of ['pins', 'organic'] as const) {
    const supports = { ...DEFAULT_SUPPORTS, enabled: true, style }
    const a = sliceSupported(job, whole, supports), b = sliceSupported({ ...job, fast: true }, whole, supports)
    if (!same(a.support, b.support)) throw new Error('It places supports differently from Boaty.')
    // The first part holds the time it was made.
    if (!same(a.parts.slice(1), b.parts.slice(1)) || !same(a.islands, b.islands) || !same(a.cups, b.cups)) throw new Error('It slices differently from Boaty.')
  }
}
