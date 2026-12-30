// Printing with several filaments: what kind of printer it is, which filaments a plate uses, and
// what the engine is told about them. Pure (no Electron), so the window and the tests use it too.
import type { FilamentSlot, MulticolorSettings, PrinterFilament, SliceSettings, SlotMatch } from '../../src/types/slicing'

/** Most filaments one plate may use. */
export const MAX_SLOTS = 16
export const SLOT_COLORS = ['#F2C94C', '#2F80ED', '#E5484D', '#30A46C', '#F2F2F2', '#1C1C1E', '#F76B15', '#8E4EC6', '#00A2C7', '#E93D82', '#A18072', '#8B8D98', '#BDEE63', '#5B5BD6', '#FFB3A7', '#0B6E4F']

/**
 * How a printer changes filament:
 * - heads: a print head for each filament (tool changers, dual heads). Filament n is head n.
 * - nozzles: several nozzles, each fed several filaments (Bambu Lab H2D, H2C).
 * - unit: one nozzle, and a unit that swaps filaments by itself (AMS, IFS, CFS, ACE).
 * - hand: one nozzle, and the print pauses for you to swap.
 */
export type ColorKind = 'heads' | 'nozzles' | 'unit' | 'hand'
export interface ColorSetup {
  kind: ColorKind
  nozzles: number
  /** Filaments it can use in one print. */
  max: number
  /** One nozzle: the person can say whether it has a filament unit. */
  canChoose: boolean
}

/** Printers with a filament unit whose engine profile has no filament change G-code to tell it by. */
const HAS_UNIT = /\bAD5X\b|\bCreator 5\b|\bKobra (3|S1)\b/i

export function colorSetup(resolved: Record<string, string>, machine: string, mc?: MulticolorSettings): ColorSetup {
  const nozzles = Math.max(1, (resolved.nozzle_diameter ?? '').split(',').filter((s) => s.trim()).length)
  const shared = resolved.single_extruder_multi_material === '1'
  if (nozzles > 1) return shared ? { kind: 'nozzles', nozzles, max: MAX_SLOTS, canChoose: false } : { kind: 'heads', nozzles, max: Math.min(MAX_SLOTS, nozzles), canChoose: false }
  const unit = mc?.swap ? mc.swap === 'unit' : HAS_UNIT.test(machine) || !!(resolved.change_filament_gcode ?? '').trim()
  return { kind: unit ? 'unit' : 'hand', nozzles, max: MAX_SLOTS, canChoose: true }
}

const HEX = /^#[0-9a-f]{6}$/i
const okColor = (c: unknown, i: number) => (typeof c === 'string' && HEX.test(c) ? c.toUpperCase() : SLOT_COLORS[i % SLOT_COLORS.length]!)

/** The filaments set up, checked. The first is always the main filament setting. */
export function slotsOf(s: Pick<SliceSettings, 'filament' | 'slots'>): FilamentSlot[] {
  const list = Array.isArray(s.slots) && s.slots.length ? s.slots.slice(0, MAX_SLOTS) : [{} as FilamentSlot]
  return list.map((x, i) => ({
    filament: i === 0 || typeof x?.filament !== 'string' || !x.filament || x.filament.length > 300 ? s.filament : x.filament,
    color: okColor(x?.color, i),
    ...(Number.isInteger(x?.nozzle) && x.nozzle! >= 1 && x.nozzle! <= MAX_SLOTS ? { nozzle: x.nozzle } : {}),
  }))
}

export function cleanMulticolor(m: unknown): MulticolorSettings {
  const x = (m && typeof m === 'object' ? m : {}) as MulticolorSettings
  const out: MulticolorSettings = {}
  if (x.swap === 'unit' || x.swap === 'hand') out.swap = x.swap
  if (typeof x.tower === 'boolean') out.tower = x.tower
  if (typeof x.purge === 'number' && Number.isFinite(x.purge)) out.purge = Math.max(10, Math.min(500, Math.round(x.purge)))
  if (x.nozzles === 'manual') out.nozzles = 'manual'
  return out
}

/** The filaments to send for a plate that uses filaments up to number `highest`. Unset ones repeat the first. */
export function slotsFor(slots: FilamentSlot[], highest: number): FilamentSlot[] {
  const n = Math.max(1, Math.min(MAX_SLOTS, highest))
  return Array.from({ length: n }, (_, i) => slots[i] ?? { filament: slots[0]!.filament, color: SLOT_COLORS[i % SLOT_COLORS.length]! })
}

/** The engine's own share of the purge table that it uses. */
const ENGINE_PURGE = 0.3

/**
 * Command-line settings for several filaments. The engine takes these only from its command line:
 * in preset files it ignores them and falls back to its own colours with no tower.
 */
export function multicolorArgs(slots: FilamentSlot[], setup: ColorSetup, mc: MulticolorSettings): string[] {
  if (slots.length < 2) return []
  const args = [`--filament-colour=${slots.map((s) => s.color).join(';')}`, `--enable-prime-tower=${mc.tower === false ? 0 : 1}`]
  if (mc.purge !== undefined) args.push(`--flush-multiplier=${Array(setup.nozzles).fill(+((ENGINE_PURGE * mc.purge) / 100).toFixed(3)).join(',')}`)
  if (setup.kind === 'nozzles' && mc.nozzles === 'manual') {
    args.push('--filament-map-mode=Manual', `--filament-map=${slots.map((s) => Math.min(setup.nozzles, s.nozzle ?? 1)).join(',')}`)
  }
  return args
}

/** Printer settings for swapping by hand: pause with M600 instead of tool commands a one-nozzle printer can't follow. */
export function handSwapKeys(slots: FilamentSlot[], setup: ColorSetup, resolved: Record<string, string> = {}): Record<string, string> {
  if (slots.length < 2 || setup.kind !== 'hand') return {}
  // Says which filament to have loaded at the start: the engine leaves the first change out.
  const start = `; Boaty: first filament {initial_extruder + 1}\n${resolved.machine_start_gcode ?? ''}`
  return { ...(resolved.machine_start_gcode ? { machine_start_gcode: start } : {}), manual_filament_change: '1', single_extruder_multi_material: '1', change_filament_gcode: '; Boaty: filament {next_extruder + 1}\nM117 Load filament {next_extruder + 1}\nM600' }
}

/** Why this plate can't print on this printer, or null. */
export function colorProblem(highest: number, setup: ColorSetup): string | null {
  if (highest <= setup.max) return null
  return `This plate uses filament ${highest}, but the printer has ${setup.max} print head${setup.max === 1 ? '' : 's'}, one for each filament. Change the parts or paint that use filament ${setup.max + 1} and up.`
}

const rgb = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) as [number, number, number]
/** How different two colours look, 0 to about 765 (red-weighted distance). */
export function colorDistance(a: string, b: string): number {
  const [r1, g1, b1] = rgb(a), [r2, g2, b2] = rgb(b)
  const r = (r1 + r2) / 2
  return Math.sqrt((2 + r / 256) * (r1 - r2) ** 2 + 4 * (g1 - g2) ** 2 + (2 + (255 - r) / 256) * (b1 - b2) ** 2)
}

/** The basic material in a name like "PLA-CF" or "Silk PLA" (PLA for both), for telling a PLA slot from a PETG one. */
export const baseMaterial = (s: string) => /PLA|PETG|PCTG|PET|ABS|ASA|TPU|PA|PC|PVA|HIPS|PP/.exec(s.toUpperCase())?.[0] ?? s.toUpperCase().trim()

/**
 * Pairs each filament of the print with a slot in the printer: same material first, then the nearest
 * colour, each slot used once while there are enough. Null where nothing suitable is loaded.
 */
export function matchSlots(tools: PrinterFilament[], loaded: PrinterFilament[]): SlotMatch[] {
  const pairs = tools.flatMap((t) =>
    loaded.filter((s) => s.loaded !== false && baseMaterial(s.material) === baseMaterial(t.material)).map((s) => ({ t, s, d: colorDistance(t.color, s.color) })),
  )
  pairs.sort((a, b) => a.d - b.d)
  const got = new Map<number, number>()
  const used = new Set<number>()
  for (const p of pairs) {
    if (got.has(p.t.id) || used.has(p.s.id)) continue
    got.set(p.t.id, p.s.id)
    used.add(p.s.id)
  }
  return tools.map((t) => ({ tool: t.id, slot: got.get(t.id) ?? null }))
}

/** Filament changes, and the share of the plastic that goes into the purge tower, counted from finished G-code. */
export function countChanges(gcode: string): { changes: number; towerShare: number } {
  let changes = 0
  let tool = -1
  let tower = false
  let inTower = 0
  let all = 0
  let relative = true
  let at = 0
  for (const m of gcode.matchAll(/^(?:T(\d+)|M600|; ?(?:TYPE|FEATURE): ?(.*)|M8([23])\b|G92 .*?E(-?[\d.]+)|G[123] .*?E(-?\.?[\d.]+))/gm)) {
    if (m[1] !== undefined) {
      const n = Number(m[1])
      if (n < MAX_SLOTS && n !== tool) {
        if (tool >= 0) changes++
        tool = n
      }
    } else if (m[0] === 'M600') changes++
    else if (m[2] !== undefined) tower = /^(prime|wipe) tower/i.test(m[2])
    else if (m[3] !== undefined) relative = m[3] === '3'
    else if (m[4] !== undefined) at = Number(m[4])
    else {
      const e = Number(m[5])
      const d = relative ? e : e - at
      at = e
      all += d
      if (tower) inTower += d
    }
  }
  return { changes, towerShare: all > 0 ? Math.max(0, Math.min(1, inTower / all)) : 0 }
}

type Box = { x0: number; y0: number; x1: number; y1: number }
const points = (s: string | undefined) =>
  (s ?? '').split(',').map((p) => p.split('x').map(Number)).filter((p) => p.length === 2 && p.every(Number.isFinite)) as [number, number][]
const boxOf = (pts: [number, number][]): Box | null =>
  pts.length < 3 ? null : { x0: Math.min(...pts.map((p) => p[0])), y0: Math.min(...pts.map((p) => p[1])), x1: Math.max(...pts.map((p) => p[0])), y1: Math.max(...pts.map((p) => p[1])) }

const inside = (poly: [number, number][], x: number, y: number) => {
  let odd = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [x0, y0] = poly[i]!, [x1, y1] = poly[j]!
    if (y0 > y !== y1 > y && x < ((x1 - x0) * (y - y0)) / (y1 - y0) + x0) odd = !odd
  }
  return odd
}
/** Whether an outline (a blocked corner, or a frame around the bed) and a box share any ground. */
function meets(poly: [number, number][], b: Box): boolean {
  if (poly.length < 3) return false
  for (let i = 0; i <= 8; i++) for (let k = 0; k <= 8; k++) if (inside(poly, b.x0 + ((b.x1 - b.x0) * i) / 8, b.y0 + ((b.y1 - b.y0) * k) / 8)) return true
  // A thin strip can pass between those points: check along the outline too.
  return poly.some(([x0, y0], i) => {
    const [x1, y1] = poly[(i + 1) % poly.length]!
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 2))
    for (let q = 0; q <= n; q++) {
      const x = x0 + ((x1 - x0) * q) / n, y = y0 + ((y1 - y0) * q) / n
      if (x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1) return true
    }
    return false
  })
}

/** Least depth (mm) that keeps a tower of this height standing. */
const steadyDepth = (h: number) => (h <= 5 ? 8 : h <= 100 ? 8 + (h / 100) * 12 : Math.min(60, 20 + (h - 100) * 0.12))

export interface TowerSpot {
  x: number
  y: number
}

/**
 * Finds free room on the bed for the purge tower, close to the models. The engine doesn't move the
 * tower itself when run from the command line, and its default spot is off many beds. `spare` adds
 * room, for trying again when the tower turned out bigger. Null when nothing fits.
 */
export function placeTower(
  s: Record<string, string>,
  models: Box[],
  opts: { height: number; layer: number; filaments: number; purge: number; spare?: number },
): TowerSpot | null {
  let bed = boxOf(points(s.printable_area))
  if (!bed) return null
  // With several nozzles, only where every one of them reaches.
  for (const area of (s.extruder_printable_area ?? '').split('#')) {
    const b = boxOf(points(area))
    if (b) bed = { x0: Math.max(bed.x0, b.x0), y0: Math.max(bed.y0, b.y0), x1: Math.min(bed.x1, b.x1), y1: Math.min(bed.y1, b.y1) }
  }
  const blocked = points(s.bed_exclude_area)
  const n = (k: string, or: number) => {
    const v = Number.parseFloat(s[k] ?? '')
    return Number.isFinite(v) ? v : or
  }
  const width = n('prime_tower_width', 60)
  const brim = n('prime_tower_brim_width', 3)
  const edge = (brim < 0 ? 8 : brim) + 2 + (opts.spare ?? 0) / 3
  const perChange = n('prime_volume', 45) + (s.purge_in_prime_tower === '1' && s.single_extruder_multi_material === '1' ? (180 * opts.purge) / 100 : 0)
  const depth = Math.max(steadyDepth(opts.height), (opts.filaments * perChange) / (Math.max(0.05, opts.layer) * width)) + (opts.spare ?? 0)
  // Room for skirts, brims and supports around the models.
  const around = models.map((m) => ({ x0: m.x0 - 6, y0: m.y0 - 6, x1: m.x1 + 6, y1: m.y1 + 6 }))
  const cx = models.length ? (Math.min(...models.map((m) => m.x0)) + Math.max(...models.map((m) => m.x1))) / 2 : (bed.x0 + bed.x1) / 2
  const cy = models.length ? (Math.min(...models.map((m) => m.y0)) + Math.max(...models.map((m) => m.y1))) / 2 : (bed.y0 + bed.y1) / 2
  let best: TowerSpot | null = null
  let far = Infinity
  for (let y = bed.y0 + edge; y + depth + edge <= bed.y1; y += 3)
    for (let x = bed.x0 + edge; x + width + edge <= bed.x1; x += 3) {
      const t = { x0: x - edge, y0: y - edge, x1: x + width + edge, y1: y + depth + edge }
      if (around.some((m) => t.x0 < m.x1 && t.x1 > m.x0 && t.y0 < m.y1 && t.y1 > m.y0) || meets(blocked, t)) continue
      // Behind the models when it makes little difference, out of the way of the view.
      const d = Math.hypot(x + width / 2 - cx, y + depth / 2 - cy) - (y > cy ? 10 : 0)
      if (d < far) {
        far = d
        best = { x: +x.toFixed(1), y: +y.toFixed(1) }
      }
    }
  return best
}

export const towerArgs = (t: TowerSpot) => [`--wipe-tower-x=${t.x}`, `--wipe-tower-y=${t.y}`]
