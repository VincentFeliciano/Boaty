// Bed adhesion: one-click ways to stop prints warping or peeling off the bed (mouse ears, a brim, a
// strong grip, a raft), the finer settings behind them, and a guard so a chosen brim is never 0 mm
// wide. Every key and value is an OrcaSlicer 2.5.2 setting (checked against its PrintConfig.cpp and
// a real slice's settings block). Kept apart from the UI so it can be unit tested.
import type { BrimType, SliceOverrides } from '../../src/types/slicing'
import type { CleanupField } from './quality'

export type AdhesionId = 'standard' | 'ears' | 'brim' | 'strong' | 'raft'

export const ADHESION_PRESETS: { id: AdhesionId; label: string; what: string }[] = [
  { id: 'standard', label: "Printer's own", what: "The printer's own brim, skirt and first layer." },
  { id: 'ears', label: 'Mouse ears', what: 'Small round pads under each sharp corner, where warping starts. Holds corners down and peels off easily.' },
  { id: 'brim', label: 'Brim', what: 'A 5 mm flat ring around the bottom of the part, joined to it. The everyday fix for edges lifting.' },
  {
    id: 'strong',
    label: 'Strong grip',
    what: 'A wide 10 mm brim touching the part, wider and slower first-layer lines and no fan for the first 3 layers. For big flat parts and warp-prone plastics; ABS, ASA, PC and nylon also get a draft shield.',
  },
  { id: 'raft', label: 'Raft', what: 'A thick pad printed first, with the part on top. Grips the best and hides a bumpy bed, but uses more plastic and leaves a rougher bottom.' },
]

/** Plastics that shrink a lot as they cool and need the strongest grip. */
export const WARPY = /\b(ABS|ASA|PC|PA|PA\d+|NYLON|PP|HIPS|PEEK|PEI|PCTG-CF|PA-CF|PET-CF)\b/i

export const ADHESION_GROUPS: { title: string; hint: string; fields: CleanupField[] }[] = [
  {
    title: 'Mouse ears',
    hint: 'Used when Brim is set to Mouse ears. The ear size is the brim width above.',
    fields: [
      { key: 'brim_ears_max_angle', label: 'Corners sharper than', type: 'num', unit: '°', min: 0, max: 180, step: 5, title: 'Corners with an angle below this get an ear. 125° catches square corners and most others; lower it to put ears only on the sharpest.' },
      { key: 'brim_ears_detection_length', label: 'Corner detection', type: 'num', unit: 'mm', min: 0, max: 10, step: 0.5, title: 'How much of the outline is looked at to find a corner. Raise it on curvy, low-poly models so small facets don’t each get an ear.' },
      { key: 'brim_ears_outer_only', label: 'Outside only', type: 'bool', title: 'Ears only on the outside of the part, not inside holes.' },
    ],
  },
  {
    title: 'First layer grip',
    hint: 'A good first layer is most of the fight against warping.',
    fields: [
      { key: 'initial_layer_print_height', label: 'First layer height', type: 'num', unit: 'mm', min: 0.08, max: 0.6, step: 0.02, title: 'A slightly thicker first layer (0.25–0.3 mm on a 0.4 nozzle) forgives an uneven bed.' },
      { key: 'initial_layer_line_width', label: 'First layer width', type: 'pct', unit: '% of nozzle', min: 80, max: 200, step: 5, title: 'Wider first-layer lines press more plastic onto the bed. 110–130% grips better.' },
      { key: 'first_layer_flow_ratio', label: 'First layer flow', type: 'num', unit: '×', min: 0.8, max: 1.3, step: 0.01, title: 'A little more plastic on the first layer (1.02–1.05) fills gaps so it sticks everywhere. Too much makes elephant foot.' },
      { key: 'close_fan_the_first_x_layers', label: 'No fan for the first', type: 'num', unit: 'layers', min: 0, max: 20, step: 1, title: 'Keep the part-cooling fan off for this many layers: plastic that cools slowly sticks better and shrinks less.' },
    ],
  },
  {
    title: 'Skirt',
    hint: 'A loop around the part that primes the nozzle before printing starts.',
    fields: [
      { key: 'skirt_type', label: 'Skirt around', type: 'sel', title: 'One skirt around everything on the plate, or one around each part.', opts: [['combined', 'Everything'], ['perobject', 'Each part']] },
      { key: 'skirt_speed', label: 'Skirt speed', type: 'num', unit: 'mm/s', min: 0, max: 300, step: 5, title: 'How fast the skirt is printed. 0 uses the first layer speed.' },
      { key: 'min_skirt_length', label: 'Skirt at least', type: 'num', unit: 'mm', min: 0, max: 2000, step: 10, title: 'Adds loops until the skirt is at least this long, so small parts still get a fully primed nozzle.' },
    ],
  },
  {
    title: 'Raft',
    hint: 'Used when Raft is more than 0 layers.',
    fields: [
      { key: 'raft_contact_distance', label: 'Gap to part', type: 'num', unit: 'mm', min: 0, max: 1, step: 0.05, title: 'Space between the raft and the part. Bigger peels off more easily; smaller gives a smoother bottom.' },
      { key: 'raft_expansion', label: 'Raft wider by', type: 'num', unit: 'mm', min: 0, max: 20, step: 0.5, title: 'How far the raft reaches past the part.' },
      { key: 'raft_first_layer_expansion', label: 'Raft base wider by', type: 'num', unit: 'mm', min: 0, max: 20, step: 0.5, title: 'How far the raft’s first layer reaches past the part: more grips better.' },
      { key: 'raft_first_layer_density', label: 'Raft base density', type: 'pct', unit: '%', min: 10, max: 100, step: 5, title: 'How solid the raft’s first layer is.' },
    ],
  },
]

export const ADHESION_KEYS = ADHESION_GROUPS.flatMap((g) => g.fields.map((f) => f.key))

/** The override settings an adhesion preset may set (and that choosing another one clears). */
export const ADHESION_OVERRIDES: (keyof SliceOverrides)[] = ['brim', 'brimType', 'brimWidth', 'brimGap', 'skirt', 'skirtLoops', 'skirtDistance', 'skirtHeight', 'raftLayers', 'speedFirstLayer']

export interface AdhesionContext {
  /** The filament's type, e.g. PLA, PETG, ABS. */
  material?: string
  /** The preset's first-layer speed, mm/s. */
  firstLayerSpeed?: number
}

export function adhesionSettings(id: AdhesionId, ctx: AdhesionContext = {}): { overrides: Partial<SliceOverrides>; extra: Record<string, string> } {
  switch (id) {
    case 'standard':
      return { overrides: {}, extra: {} }
    case 'ears':
      return { overrides: { brimType: 'ears', brimWidth: 6, brimGap: 0.1 }, extra: { brim_ears_max_angle: '125', brim_ears_detection_length: '1' } }
    case 'brim':
      return { overrides: { brimType: 'outer', brimWidth: 5, brimGap: 0.1 }, extra: { close_fan_the_first_x_layers: '2' } }
    case 'strong': {
      const f = ctx.firstLayerSpeed
      const out: Partial<SliceOverrides> = { brimType: 'outer', brimWidth: 10, brimGap: 0, speedFirstLayer: f && f > 0 ? Math.max(10, Math.min(20, Math.round(f * 0.6))) : 20 }
      if (ctx.material && WARPY.test(ctx.material)) out.skirt = 'shield'
      return { overrides: out, extra: { close_fan_the_first_x_layers: '3', initial_layer_line_width: '120%' } }
    }
    case 'raft':
      return { overrides: { raftLayers: 3, brimType: 'none' }, extra: { raft_first_layer_expansion: '3', close_fan_the_first_x_layers: '2' } }
  }
}

/** The plate's settings with an adhesion preset applied, clearing what the previous one set. */
export function withAdhesion(o: SliceOverrides, id: AdhesionId, ctx: AdhesionContext = {}): SliceOverrides {
  const a = adhesionSettings(id, ctx)
  const out: SliceOverrides = { ...o }
  for (const k of ADHESION_OVERRIDES) delete out[k]
  const extra = { ...(o.extra ?? {}) }
  for (const k of ADHESION_KEYS) delete extra[k]
  Object.assign(out, a.overrides)
  Object.assign(extra, a.extra)
  if (Object.keys(extra).length) out.extra = extra
  else delete out.extra
  if (id === 'standard') delete out.adhesion
  else out.adhesion = id
  return out
}

/** What to use for this part and plastic, and why. */
export function suggestAdhesion(material: string | undefined, size: { x: number; y: number; z: number } | undefined): { id: AdhesionId; why: string } | null {
  if (material && WARPY.test(material)) return { id: 'strong', why: `${material.toUpperCase()} shrinks a lot as it cools and pulls its edges up.` }
  if (!size) return null
  const foot = Math.min(size.x, size.y)
  const long = Math.max(size.x, size.y)
  if (foot > 0 && size.z > 3 * foot) return { id: 'brim', why: 'Tall and narrow: a brim keeps it from being knocked over.' }
  if (long >= 150) return { id: 'ears', why: 'Long parts pull their corners up as they cool.' }
  if (material && /PETG|PCTG|TPU/i.test(material) && long >= 80) return { id: 'ears', why: `${material.toUpperCase()} corners can lift on bigger parts.` }
  return null
}

const BRIM_ENGINE: Record<string, BrimType> = { no_brim: 'none', outer_only: 'outer', inner_only: 'inner', outer_and_inner: 'both', auto_brim: 'auto', brim_ears: 'ears' }

/**
 * Many printer presets ship with a brim width of 0, so choosing a brim draws nothing. When a brim
 * is chosen (here or in the preset) and its width would be 0, give it a sensible one.
 */
export function brimWidthFix(o: SliceOverrides, preset: Record<string, string>): SliceOverrides {
  const type = o.brimType ?? (o.brim === undefined ? BRIM_ENGINE[preset.brim_type ?? ''] : o.brim ? 'outer' : 'none')
  if (!type || type === 'none' || type === 'auto') return o
  if (o.brimWidth !== undefined && o.brimWidth > 0) return o
  const presetWidth = Number.parseFloat(preset.brim_width ?? '')
  if (o.brimWidth === undefined && presetWidth > 0) return o
  return { ...o, brimType: type, brimWidth: type === 'ears' ? 6 : 5 }
}
