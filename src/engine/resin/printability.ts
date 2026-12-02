// How likely a sliced resin print is to work, with the reason for every point lost. Forces are rough
// estimates from layer area: good for comparing ways to print a model, not for engineering.
import { PEEL } from './loads.ts'
import type { ResinOutput } from './slice.ts'


export interface PrintFinding {
  level: 'good' | 'warn' | 'bad'
  text: string
  /** Layer to show (0-based). */
  layer?: number
}

export interface Printability {
  score: number
  findings: PrintFinding[]
  peakArea: number
  peakLayer: number
  /** Estimated strongest pull on the print (N). */
  peel: number
  /** How much of the supports' strength that takes (0–1+), when supported. */
  load?: number
}

export function printability(
  r: Pick<ResinOutput, 'areas' | 'islandCount' | 'islands' | 'cups' | 'hollow'>,
  o: { plateArea: number; bottomLayers: number; layerHeight: number; supports?: { count: number; missed: number; load: number; narrow?: boolean }; height: number; drain?: boolean },
): Printability {
  const f: PrintFinding[] = []
  let score = 100
  const lose = (points: number, level: PrintFinding['level'], text: string, layer?: number) => {
    score -= points
    f.push({ level, text, layer })
  }
  const skip = Math.min(r.areas.length - 1, Math.max(o.bottomLayers, o.supports ? Math.ceil(4 / o.layerHeight) : 0))
  let peakArea = 0
  let peakLayer = 0
  let jump = 0
  let jumpLayer = 0
  for (let l = skip; l < r.areas.length; l++) {
    if (r.areas[l]! > peakArea) {
      peakArea = r.areas[l]!
      peakLayer = l
    }
    if (l > skip && r.areas[l]! - r.areas[l - 1]! > jump) {
      jump = r.areas[l]! - r.areas[l - 1]!
      jumpLayer = l
    }
  }
  const cm2 = (a: number) => `${(a / 100).toFixed(a < 1000 ? 1 : 0)} cm²`
  if (r.islandCount) lose(Math.min(45, 15 + r.islandCount * 3), 'bad', `${r.islandCount} island${r.islandCount === 1 ? '' : 's'} start in mid-air. Add supports to them.`, r.islands[0]?.layer)
  else f.push({ level: 'good', text: 'No islands: every part grows from the layer below.' })
  const trapped = r.cups.filter((c) => c.kind === 'trapped')
  const cups = r.cups.filter((c) => c.kind === 'cup')
  if (trapped.length) lose(Math.min(30, 15 + trapped.length * 5), 'bad', `${trapped.length} sealed hollow${trapped.length === 1 ? ' keeps' : 's keep'} ${(trapped.reduce((a, c) => a + c.volumeMm3, 0) / 1000).toFixed(1)} ml of liquid resin inside. It needs a drain hole.`, trapped[0]!.from)
  if (cups.length) lose(cups[0]!.areaMm2 < 60 ? 3 : Math.min(30, 10 + cups.length * 4), 'warn', cups[0]!.areaMm2 < 60 ? `${cups.length} small suction cup${cups.length === 1 ? '' : 's'} (largest ${Math.round(cups[0]!.areaMm2)} mm²): usually fine at a slow lift.` : `${cups.length} suction cup${cups.length === 1 ? '' : 's'} (largest ${cm2(cups[0]!.areaMm2)}): a hollow sealed against the film pulls hard on every lift. Tilt the model or add a drain hole near where it starts.`, cups[0]!.from)
  if (!r.cups.length) f.push({ level: 'good', text: 'No suction cups or trapped resin.' })
  if (r.hollow?.blocked) lose(20, 'bad', 'A drain hole could not open because the floor is on the plate.')
  const peel = peakArea * PEEL
  const share = peakArea / o.plateArea
  if (share > 0.5) lose(15, 'warn', `The largest layer covers ${Math.round(share * 100)}% of the plate (${cm2(peakArea)}): use a slow lift.`, peakLayer)
  else if (peakArea > 2500) lose(6, 'warn', `The largest layer is ${cm2(peakArea)}: tilting the model would peel more gently.`, peakLayer)
  else f.push({ level: 'good', text: `Largest layer ${cm2(peakArea)}, about ${peel.toFixed(peel < 10 ? 1 : 0)} N of pull.`, layer: peakLayer })
  if (jump > 400 && jump > peakArea * 0.35) lose(8, 'warn', `The layer area jumps by ${cm2(jump)} at once: a big flat face starts there. Tilt it 10–30°.`, jumpLayer)
  let load: number | undefined
  if (o.supports?.count) {
    load = o.supports.load
    if (load > 1) lose(20, 'bad', `The supports look too weak: the hardest-pulled tip would take about ${Math.round(load * 100)}% of what it holds. Tilt or hollow the model, or use a heavier preset.`, peakLayer)
    else if (load > 0.67) lose(8, 'warn', `The hardest-pulled tip takes about ${Math.round(load * 100)}% of what it holds. A heavier preset would be safer.`, peakLayer)
    else if (load > 0) f.push({ level: 'good', text: `${o.supports.count} supports: the hardest-pulled tip takes about ${Math.max(1, Math.round(load * 100))}% of what it holds.` })
    if (o.supports.narrow) lose(6, 'warn', 'A wide model held up from a small patch under it: every layer pulls off-centre. Tilt it so the long overhangs face the plate and get supports.')
    if (o.supports.missed) lose(Math.min(8, 2 + o.supports.missed), 'warn', `${o.supports.missed} spot${o.supports.missed === 1 ? '' : 's'} had no room for a support.`)
  }
  const order = { bad: 0, warn: 1, good: 2 }
  f.sort((a, b) => order[a.level] - order[b.level])
  return { score: Math.max(0, Math.round(score)), findings: f, peakArea, peakLayer, peel, load }
}
