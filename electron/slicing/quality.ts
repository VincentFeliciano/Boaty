// Print quality: one-click presets and the clean-up settings behind them. Every key and value here
// is an OrcaSlicer 2.5.2 setting (checked against its PrintConfig.cpp and a real slice's settings
// block). Kept apart from the UI so it can be unit tested.
import type { SliceOverrides } from '../../src/types/slicing'

export type QualityId = 'draft' | 'standard' | 'fine' | 'ultra'

export const QUALITY_PRESETS: { id: QualityId; label: string; what: string }[] = [
  { id: 'draft', label: 'Draft', what: 'Thick layers, fastest. For test fits and rough parts.' },
  { id: 'standard', label: 'Standard', what: "The printer's own settings." },
  {
    id: 'fine',
    label: 'Fine detail',
    what: 'Thin layers, a hidden (scarf) seam, careful outer walls and an ironed top. Sharper detail and a cleaner outside; takes longer.',
  },
  {
    id: 'ultra',
    label: 'Ultra smooth',
    what: 'Thinnest layers on curves and slopes (thicker on straight walls), every top surface ironed, slow and gentle outer walls. Smoothest finish; much slower.',
  },
]

/** One clean-up setting: an OrcaSlicer key, shown as a choice, a switch or a number. */
export interface CleanupField {
  key: string
  label: string
  title: string
  type: 'sel' | 'bool' | 'num' | 'pct'
  opts?: [string, string][]
  unit?: string
  min?: number
  max?: number
  step?: number
}

export const CLEANUP_GROUPS: { title: string; hint: string; fields: CleanupField[] }[] = [
  {
    title: 'Seam',
    hint: 'Each wall loop starts and ends somewhere; that spot is the seam. A scarf seam fades the start and end into each other so there is no bump.',
    fields: [
      {
        key: 'seam_position',
        label: 'Seam position',
        type: 'sel',
        title: 'Where each loop starts. Aligned stacks the seams into one neat line; Back hides it at the back; Random scatters it (no line, but a rougher surface).',
        opts: [['aligned', 'Aligned'], ['aligned_back', 'Aligned, at the back'], ['back', 'Back'], ['nearest', 'Nearest'], ['random', 'Random']],
      },
      {
        key: 'seam_slope_type',
        label: 'Scarf seam',
        type: 'sel',
        title: 'Ramps the start and end of each loop into each other, hiding the seam bump.',
        opts: [['none', 'Off'], ['external', 'Outside walls'], ['all', 'All walls']],
      },
      { key: 'seam_slope_conditional', label: 'Scarf only on curves', type: 'bool', title: 'Use the scarf seam only where there is no sharp corner to hide the seam in.' },
      { key: 'staggered_inner_seams', label: 'Stagger inner seams', type: 'bool', title: 'Moves the inner walls’ seams apart so they don’t stack behind the outer one.' },
    ],
  },
  {
    title: 'Walls',
    hint: 'How the outside is printed. These matter most for sharp detail and a clean surface.',
    fields: [
      {
        key: 'wall_generator',
        label: 'Wall style',
        type: 'sel',
        title: 'Arachne varies the line width to fill thin details and lettering; Classic keeps every line the same width.',
        opts: [['arachne', 'Arachne (fine detail)'], ['classic', 'Classic']],
      },
      {
        key: 'wall_sequence',
        label: 'Wall order',
        type: 'sel',
        title: 'Inner first gives a cleaner outside; Outer first gives the most exact size; Inner-outer-inner gives both, with better overhangs.',
        opts: [['inner wall/outer wall', 'Inner, then outer'], ['outer wall/inner wall', 'Outer, then inner'], ['inner-outer-inner wall', 'Inner, outer, inner']],
      },
      { key: 'precise_outer_wall', label: 'Precise outer wall', type: 'bool', title: 'Places the outer wall exactly on the model’s surface for accurate sizes and crisp edges.' },
      { key: 'detect_thin_wall', label: 'Print thin walls', type: 'bool', title: 'Prints walls too thin for two lines with a single line instead of leaving them out.' },
      { key: 'only_one_wall_top', label: 'One wall on top', type: 'bool', title: 'Only one wall on top surfaces, leaving more room for neat top lines.' },
    ],
  },
  {
    title: 'Top surfaces',
    hint: 'Ironing runs the hot nozzle over a top surface again with a trickle of plastic, melting the lines flat.',
    fields: [
      {
        key: 'ironing_type',
        label: 'Ironing',
        type: 'sel',
        title: 'Smooths flat tops. Topmost only irons the very top; Top surfaces irons every top; All solid irons every solid layer (slowest).',
        opts: [['no ironing', 'Off'], ['topmost', 'Topmost only'], ['top', 'Top surfaces'], ['solid', 'All solid']],
      },
      { key: 'ironing_flow', label: 'Ironing flow', type: 'pct', unit: '%', min: 1, max: 30, step: 1, title: 'Plastic used while ironing. Raise it if ironed tops show gaps; lower it if they look wavy.' },
      { key: 'ironing_spacing', label: 'Ironing spacing', type: 'num', unit: 'mm', min: 0.05, max: 1, step: 0.05, title: 'Distance between ironing passes. Smaller is smoother and slower.' },
      {
        key: 'top_surface_pattern',
        label: 'Top pattern',
        type: 'sel',
        title: 'How top surfaces are filled. Monotonic lines all run the same way for an even shine.',
        opts: [
          ['monotonicline', 'Monotonic lines'],
          ['monotonic', 'Monotonic'],
          ['rectilinear', 'Rectilinear'],
          ['alignedrectilinear', 'Aligned rectilinear'],
          ['concentric', 'Concentric'],
          ['hilbertcurve', 'Hilbert curve'],
          ['archimedeanchords', 'Archimedean chords'],
          ['octagramspiral', 'Octagram spiral'],
        ],
      },
    ],
  },
  {
    title: 'Accuracy',
    hint: 'Corrections so parts come out the size they were drawn.',
    fields: [
      { key: 'precise_z_height', label: 'Precise Z height', type: 'bool', title: 'Adjusts the last layers so the print is exactly as tall as the model.' },
      { key: 'elefant_foot_compensation', label: 'Elephant foot', type: 'num', unit: 'mm', min: 0, max: 1, step: 0.05, title: 'Pulls the first layer in by this much, so a squashed first layer doesn’t bulge out.' },
      { key: 'xy_hole_compensation', label: 'Holes bigger by', type: 'num', unit: 'mm', min: -1, max: 1, step: 0.05, title: 'Holes usually print small. A positive value makes them bigger.' },
      { key: 'xy_contour_compensation', label: 'Outside bigger by', type: 'num', unit: 'mm', min: -1, max: 1, step: 0.05, title: 'Grows (or shrinks, below 0) the outside of each part.' },
      {
        key: 'enable_arc_fitting',
        label: 'Arc fitting',
        type: 'sel',
        title: 'Writes curves as arcs (G2/G3) instead of many short lines: smoother curves on printers that handle arcs well.',
        opts: [['disabled', 'Off'], ['enabled', 'On'], ['sparse_infill', 'Infill only']],
      },
    ],
  },
  {
    title: 'Strings and scuffs',
    hint: 'Moves between parts can leave hairs or drag across the top.',
    fields: [
      { key: 'z_hop', label: 'Lift on travel', type: 'num', unit: 'mm', min: 0, max: 2, step: 0.1, title: 'Lifts the nozzle when travelling so it doesn’t scuff the print. 0 turns it off.' },
      {
        key: 'z_hop_types',
        label: 'Lift style',
        type: 'sel',
        title: 'How the nozzle lifts. Spiral and slope lifts leave fewer marks.',
        opts: [['Slope Lift', 'Slope'], ['Spiral Lift', 'Spiral'], ['Normal Lift', 'Straight up'], ['Auto Lift', 'Auto']],
      },
      { key: 'reduce_crossing_wall', label: 'Avoid crossing walls', type: 'bool', title: 'Travels around walls instead of over them: fewer strings and marks on the outside.' },
      { key: 'wipe_before_external_loop', label: 'Wipe before outer wall', type: 'bool', title: 'Wipes the nozzle before starting the outer wall, so it starts clean.' },
    ],
  },
]

export const CLEANUP_KEYS = CLEANUP_GROUPS.flatMap((g) => g.fields.map((f) => f.key))

/** What the chosen printer and presets set, for presets that scale with them. */
export interface QualityContext {
  nozzle?: number
  minLayer?: number
  maxLayer?: number
  outerWallSpeed?: number
  outerWallAccel?: number
}

export interface QualitySettings {
  overrides: Partial<SliceOverrides>
  extra: Record<string, string>
  /** Variable layer height on every part: thin layers on curves, thick on straight walls. */
  adaptive?: { min: number; max: number; quality: number }
}

/** The override settings a quality preset may set (and that choosing another one clears). */
export const QUALITY_OVERRIDES: (keyof SliceOverrides)[] = ['layerHeight', 'speedOuterWall', 'accelOuterWall', 'speedSmallPerimeter']

const round2 = (n: number) => Math.round(n * 100) / 100

/** A layer height as a share of the nozzle, kept inside the printer's own limits. */
function layer(ctx: QualityContext, share: number): number {
  const nozzle = ctx.nozzle && ctx.nozzle > 0 ? ctx.nozzle : 0.4
  const lo = ctx.minLayer && ctx.minLayer > 0 ? ctx.minLayer : 0.04
  const hi = ctx.maxLayer && ctx.maxLayer > lo ? ctx.maxLayer : nozzle * 0.8
  return round2(Math.min(hi, Math.max(lo, nozzle * share)))
}

/** A slower value: a share of the preset's own, never below `floor`. */
function slower(v: number | undefined, share: number, fallback: number, floor: number): number {
  return v && v > 0 ? Math.max(floor, Math.round(v * share)) : fallback
}

/** The settings a quality preset applies. 'standard' applies none: the printer's own preset. */
export function qualitySettings(id: QualityId, ctx: QualityContext = {}): QualitySettings {
  if (id === 'standard') return { overrides: {}, extra: {} }
  if (id === 'draft') return { overrides: { layerHeight: layer(ctx, 0.7) }, extra: {} }
  const clean: Record<string, string> = {
    wall_generator: 'arachne',
    wall_sequence: 'inner-outer-inner wall',
    precise_outer_wall: '1',
    detect_thin_wall: '1',
    seam_position: 'aligned',
    seam_slope_type: 'external',
    seam_slope_conditional: '1',
    staggered_inner_seams: '1',
    top_surface_pattern: 'monotonicline',
    only_one_wall_top: '1',
    reduce_crossing_wall: '1',
  }
  if (id === 'fine') {
    return {
      overrides: {
        layerHeight: layer(ctx, 0.3),
        speedOuterWall: slower(ctx.outerWallSpeed, 0.6, 40, 25),
        accelOuterWall: slower(ctx.outerWallAccel, 0.5, 1000, 300),
      },
      extra: { ...clean, ironing_type: 'topmost' },
    }
  }
  // Ultra smooth: thin everywhere, thinnest on curves.
  const min = layer(ctx, 0.2)
  const max = Math.max(min, layer(ctx, 0.4))
  return {
    overrides: {
      layerHeight: min,
      speedOuterWall: slower(ctx.outerWallSpeed, 0.45, 30, 15),
      accelOuterWall: slower(ctx.outerWallAccel, 0.35, 700, 200),
      speedSmallPerimeter: '50%',
    },
    extra: { ...clean, ironing_type: 'top', precise_z_height: '1' },
    adaptive: { min, max, quality: 0.9 },
  }
}

/**
 * The plate's settings with a quality preset applied: what the previous preset set is cleared
 * first, so switching presets never leaves a mix. Clean-up settings changed by hand after
 * choosing are cleared too (choosing a preset is a fresh start for these).
 */
export function withQuality(o: SliceOverrides, id: QualityId, ctx: QualityContext = {}): { overrides: SliceOverrides; adaptive?: QualitySettings['adaptive'] } {
  const q = qualitySettings(id, ctx)
  const out: SliceOverrides = { ...o }
  for (const k of QUALITY_OVERRIDES) delete out[k]
  const extra = { ...(o.extra ?? {}) }
  for (const k of CLEANUP_KEYS) delete extra[k]
  Object.assign(out, q.overrides)
  Object.assign(extra, q.extra)
  if (Object.keys(extra).length) out.extra = extra
  else delete out.extra
  if (id === 'standard') delete out.quality
  else out.quality = id
  return { overrides: out, adaptive: q.adaptive }
}
