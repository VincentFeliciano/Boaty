// Calibration prints: small test models plus the settings and layer actions that make each band
// or square of the model print differently. Pure, so it runs in tests.
import type { LayerAction } from '../../types/slicing'

export type CalibrationKind = 'temperature' | 'flow' | 'retraction' | 'pressure-advance'

export interface CalibrationPart {
  name: string
  /** World triangles, 9 floats each, standing on z = 0, centred near x = y = 0. */
  tris: Float32Array
  settings?: Record<string, string>
}

export interface Calibration {
  name: string
  parts: CalibrationPart[]
  actions: LayerAction[]
  /** What each band or square is, bottom to top / left to right, for the "pick the best" step. */
  steps: { label: string; value: number }[]
  howTo: string
}

function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number[] {
  const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]]
  return f.flatMap((t) => t.flatMap((i) => v[i]!))
}

/** A 45° overhang ramp along +x from x0 (a wedge), for seeing how each temperature handles overhangs. */
function ramp(x0: number, y0: number, y1: number, z0: number, h: number): number[] {
  const x1 = x0 + h
  const v = [[x0, y0, z0], [x0, y1, z0], [x0, y0, z0 + h], [x0, y1, z0 + h], [x1, y0, z0 + h], [x1, y1, z0 + h]]
  const f = [[0, 2, 4], [1, 5, 3], [0, 1, 3], [0, 3, 2], [2, 3, 5], [2, 5, 4], [0, 4, 5], [0, 5, 1]]
  return f.flatMap((t) => t.flatMap((i) => v[i]!))
}

const range = (from: number, to: number, step: number) => {
  const out: number[] = []
  const n = Math.min(40, Math.max(1, Math.floor(Math.abs(to - from) / Math.abs(step) + 1e-6) + 1))
  for (let i = 0; i < n; i++) out.push(+(from + Math.sign(to - from || 1) * Math.abs(step) * i).toFixed(4))
  return out
}

const SEG = 10

/** Temperature tower: one 10 mm block per temperature, hottest at the bottom. */
export function temperatureTower(hot: number, cold: number, step = 5): Calibration {
  const temps = range(Math.max(hot, cold), Math.min(hot, cold), step)
  const tris: number[] = [...box(-20, -6, 0, 20, 6, 1)]
  temps.forEach((_, i) => {
    const z0 = 1 + i * SEG
    tris.push(...box(-15, -5, z0, 10, 5, z0 + SEG - 1.2), ...ramp(10, -5, 5, z0, SEG - 1.2 - 0.01), ...box(-13, -4, z0 + SEG - 1.2, 8, 4, z0 + SEG))
  })
  return {
    name: `Temperature tower ${temps[0]}-${temps[temps.length - 1]}`,
    parts: [{ name: 'Temperature tower', tris: new Float32Array(tris) }],
    actions: temps.map((t, i) => ({ z: i === 0 ? 0.6 : 1 + i * SEG + 0.01, kind: 'temp' as const, value: String(t) })),
    steps: temps.map((t, i) => ({ label: `Block ${i + 1} from the bottom: ${t} °C`, value: t })),
    howTo: 'Each block prints hotter than the one above it. Pick the block with the cleanest overhang, least stringing and strongest layers.',
  }
}

/** Flow squares: one flat square per flow ratio, left to right. */
export function flowSquares(from = 0.9, to = 1.1, step = 0.05): Calibration {
  const flows = range(from, to, step)
  const w = 20, gap = 5
  const total = flows.length * w + (flows.length - 1) * gap
  return {
    name: 'Flow squares',
    parts: flows.map((f, i) => {
      const x0 = -total / 2 + i * (w + gap)
      return {
        name: `Flow ${Math.round(f * 100)}%`,
        tris: new Float32Array(box(x0, -w / 2, 0, x0 + w, w / 2, 3)),
        settings: { print_flow_ratio: String(f), top_surface_pattern: 'monotonic', top_shell_layers: '4' },
      }
    }),
    actions: [],
    steps: flows.map((f, i) => ({ label: `Square ${i + 1} from the left: ${Math.round(f * 100)}%`, value: f })),
    howTo: 'Run a finger over the tops. Pick the smoothest square with no gaps between lines and no ridges.',
  }
}

/** Retraction towers: two posts; every 5 mm the retraction length changes. */
export function retractionTowers(from: number, to: number, step: number): Calibration {
  const lens = range(from, to, step)
  const band = 5
  const h = lens.length * band
  return {
    name: `Retraction test ${lens[0]}-${lens[lens.length - 1]} mm`,
    parts: [
      { name: 'Left post', tris: new Float32Array([...box(-25, -4, 0, -17, 4, h), ...box(-27, -6, 0, -15, 6, 0.6)]) },
      { name: 'Right post', tris: new Float32Array([...box(17, -4, 0, 25, 4, h), ...box(15, -6, 0, 27, 6, 0.6)]) },
    ],
    actions: lens.map((mm, i) => ({ z: i === 0 ? 0.6 : i * band + 0.01, kind: 'retract' as const, value: String(mm) })),
    steps: lens.map((mm, i) => ({ label: `Band ${i + 1} from the bottom (${i * band}–${(i + 1) * band} mm): ${mm} mm`, value: mm })),
    howTo: 'The nozzle jumps between the posts every layer. Pick the lowest band with no strings between them.',
  }
}

/** Pressure advance tower: a thin-walled square; the value changes every 5 mm. */
export function pressureAdvanceTower(from: number, to: number, step: number): Calibration {
  const ks = range(from, to, step)
  const band = 5
  const h = ks.length * band
  const s = 20
  return {
    name: `Pressure advance tower ${ks[0]}-${ks[ks.length - 1]}`,
    parts: [
      {
        name: 'Pressure advance tower',
        tris: new Float32Array(box(-s, -s, 0, s, s, h)),
        settings: { wall_loops: '1', sparse_infill_density: '0%', top_shell_layers: '0', bottom_shell_layers: '1', outer_wall_speed: '100', inner_wall_speed: '100' },
      },
    ],
    actions: ks.map((k, i) => ({ z: i === 0 ? 0.6 : i * band + 0.01, kind: 'pa' as const, value: String(k) })),
    steps: ks.map((k, i) => ({ label: `Band ${i + 1} from the bottom (${i * band}–${(i + 1) * band} mm): ${k}`, value: k })),
    howTo: 'Look at the corners. Pick the band where corners are sharp: not bulging (too low) and not thin or gappy just after the corner (too high).',
  }
}
