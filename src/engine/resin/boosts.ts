// One-click boosts on top of whatever is set: stick harder to the plate, or hold the model up more.
// Each one only nudges the settings that matter, from where they are now, so it works with any resin.

import type { ResinSettings } from './printers.ts'
import type { SupportSettings } from './supports.ts'

export type Boost = 'adhesion' | 'support'

export interface BoostChange {
  settings: Partial<ResinSettings>
  supports: Partial<SupportSettings>
}

export const BOOSTS: Record<Boost, { label: string; what: string }> = {
  adhesion: {
    label: 'Extra adhesion',
    what: 'More bottom layers, a longer burn-in, a gentle step down to the normal exposure, a slower first peel, and a thicker, wider raft.',
  },
  support: {
    label: 'Extra support',
    what: 'Supports closer together with bigger tips, steeper overhangs held too, braces between tall supports, and thick anchors at the bottom.',
  },
}

const r1 = (v: number) => Math.round(v * 10) / 10
const r2 = (v: number) => Math.round(v * 100) / 100

/** What a boost changes, worked out from the settings now. Only values that move are listed. */
export function boostChange(b: Boost, s: ResinSettings, sup: SupportSettings): BoostChange {
  const settings: Partial<ResinSettings> = {}
  const supports: Partial<SupportSettings> = {}
  if (b === 'adhesion') {
    settings.bottomLayers = Math.min(15, Math.max(6, s.bottomLayers + 3))
    settings.bottomExposure = Math.min(200, Math.round(s.bottomExposure * 1.25))
    settings.transitionLayers = Math.max(4, s.transitionLayers)
    settings.bottomLiftSpeed = Math.max(10, Math.round((s.bottomLiftSpeed * 0.6) / 5) * 5)
    supports.raft = Math.min(3, Math.max(1.2, r1(sup.raft * 1.5)))
    supports.raftMargin = Math.min(10, Math.max(4, r1(sup.raftMargin + 1.5)))
  } else {
    supports.spacing = Math.max(1.5, r1(sup.spacing * 0.8))
    supports.tip = Math.min(1.2, r2(sup.tip + 0.1))
    supports.angle = Math.min(70, sup.angle + 10)
    if (sup.shaft > 0) supports.shaft = Math.min(4, r1(sup.shaft * 1.25))
    supports.brace = true
    supports.anchors = true
    supports.edges = true
    supports.autoIslands = true
  }
  for (const k of Object.keys(settings) as (keyof ResinSettings)[]) if (settings[k] === s[k]) delete settings[k]
  for (const k of Object.keys(supports) as (keyof SupportSettings)[]) if (supports[k] === sup[k]) delete supports[k]
  return { settings, supports }
}
