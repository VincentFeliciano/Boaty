// Slicing with Boaty's own supports: add them, slice, and when a drain hole lands on pins, move
// those pins to a ring around the hole and slice again with the hole where it was.

import { sliceResin, type ResinJob, type ResinOutput } from './slice.ts'
import type { Vent } from './vents.ts'
import { generateSupports, spacingOf, type SupportResult, type SupportSettings } from './supports.ts'

export interface SupportedOutput extends ResinOutput {
  support?: SupportResult
  /** Supports added under islands by the automatic passes. */
  islandFixes?: number
}

/** Pixels across the quick slice used to look for islands, and its finest and coarsest pixel (mm). */
const ACROSS = 2000
const FINEST = 0.03
const COARSEST = 0.1
const PASSES = 4

/**
 * Supports with the islands they leave cleared: slices quickly at a coarse pixel size, puts a
 * support under each island found, and looks again until there are none or nothing more helps.
 */
export function supportsWithoutIslands(
  model: Float32Array,
  s: SupportSettings,
  layerHeight: number,
  settings: ResinJob['settings'],
  progress?: (done: number) => boolean | void,
): { gen: SupportResult; extra: NonNullable<SupportSettings['extra']>; fixes: number } {
  let extra = s.extra ?? []
  const start = extra.length
  // Plain posts touch the model in the same spots as organic ones, and are much quicker to build.
  const draft = s.style === 'organic' ? { ...s, style: 'pins' as const, brace: false, spacing: spacingOf(s) } : s
  if (!s.autoIslands) return { gen: generateSupports(model, { ...s, extra }), extra, fixes: 0 }
  let gen = generateSupports(model, { ...draft, extra })
  const h = Math.max(layerHeight, 0.05)
  let final = draft === s
  for (let pass = 0; pass < PASSES + (final ? 0 : 2); pass++) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z1 = 0
    const p = gen.positions
    for (let i = 0; i < p.length; i += 3) {
      x0 = Math.min(x0, p[i]!)
      x1 = Math.max(x1, p[i]!)
      y0 = Math.min(y0, p[i + 1]!)
      y1 = Math.max(y1, p[i + 1]!)
      z1 = Math.max(z1, p[i + 2]!)
    }
    const QUICK = Math.max(FINEST, Math.min(COARSEST, Math.max(x1 - x0, y1 - y0) / ACROSS))
    const resX = Math.ceil((x1 - x0) / QUICK) + 8
    const resY = Math.ceil((y1 - y0) / QUICK) + 8
    const printer = { id: 'quick', name: 'quick', resX, resY, sizeX: resX * QUICK, sizeY: resY * QUICK, sizeZ: z1 + 10 }
    const quick = { ...settings, layerHeight: h, antialias: false, blur: 0, xyComp: 0, bottomXyComp: 0, zComp: 0, mirror: false }
    const found = sliceResin({ positions: p, printer, settings: quick, softwareVersion: '' }, (d) => progress?.(Math.min(1, (pass + d) / (PASSES + 1)))).islands
    // An island that stays where a support was already tried can't be reached; don't pile more on it.
    const fresh = found
      .map((i) => ({ x: i.x, y: i.y, dz: (i.layer + 0.5) * h - gen.lift }))
      .filter((i) => !extra.some((e) => Math.hypot(e.x - i.x, e.y - i.y) < 0.15 && Math.abs(e.dz - i.dz) < 0.5))
    if (!fresh.length) {
      if (final) break
      // The organic ones get a look of their own.
      final = true
      gen = generateSupports(model, { ...s, extra })
      continue
    }
    const had = gen.count
    const next = [...extra, ...fresh]
    const better = generateSupports(model, { ...(final ? s : draft), extra: next })
    if (better.count <= had) {
      if (final) break
      final = true
      gen = generateSupports(model, { ...s, extra })
      continue
    }
    extra = next
    gen = better
  }
  if (!final) gen = generateSupports(model, { ...s, extra })
  return { gen, extra, fixes: extra.length - start }
}

export function sliceSupported(
  job: Omit<ResinJob, 'positions'>,
  model: Float32Array,
  supports: SupportSettings | undefined,
  progress?: (done: number) => boolean | void,
): SupportedOutput {
  // Automatic supports stay off the drain holes' mouths.
  const tipR = Math.max(0.1, Math.min(1.5, supports?.tip ?? 0.4)) / 2
  if (supports && job.vents?.length) supports = { ...supports, block: [...(supports.block ?? []), ...job.vents.map((v) => ({ x: v.b[0], y: v.b[1], z: v.b[2], r: v.r + tipR + 0.4 }))] }
  if (!supports?.enabled) return sliceResin({ ...job, positions: model }, progress)
  const auto = supports.autoIslands ? 0.3 : 0
  const first = supportsWithoutIslands(model, supports, job.settings.layerHeight, job.settings, progress ? (d) => progress(d * auto) : undefined)
  supports = { ...supports, extra: first.extra }
  let gen = first.gen
  if (job.vents?.length) {
    // Vents are in the model's coordinates; the model is raised.
    let z0 = Infinity
    for (let i = 2; i < model.length; i += 3) z0 = Math.min(z0, model[i]!)
    const up = gen.lift - z0
    const raise = (v: Vent): Vent => ({ a: [v.a[0], v.a[1], v.a[2] + up], b: [v.b[0], v.b[1], v.b[2] + up], r: v.r })
    job = { ...job, vents: job.vents.map(raise) }
  }
  const twoPass = !!job.hollow?.drain
  const part = (from: number, span: number) => (progress ? (d: number) => progress(auto + (from + d * span) * (1 - auto)) : undefined)
  let out = sliceResin({ ...job, positions: gen.positions }, part(0, twoPass ? 0.5 : 1))
  if (job.hollow && out.hollow?.centres.length) {
    const r = job.hollow.diameter / 2
    const holes = out.hollow.centres.map(([x, y]) => ({ x, y, r }))
    const tip = Math.max(0.1, Math.min(1.5, supports.tip)) / 2
    const c = gen.contacts
    let hit = false
    for (let i = 0; i < c.length && !hit; i += 2) hit = holes.some((d) => Math.hypot(c[i]! - d.x, c[i + 1]! - d.y) <= d.r + tip + 0.3)
    if (hit) {
      gen = generateSupports(model, supports, holes)
      out = sliceResin({ ...job, positions: gen.positions, hollow: { ...job.hollow, at: out.hollow.centres } }, part(0.5, 0.5))
    }
  }
  progress?.(1)
  return { ...out, support: gen, islandFixes: first.fixes }
}
