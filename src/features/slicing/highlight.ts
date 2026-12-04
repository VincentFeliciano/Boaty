// Lights up in 3D what the setting under the pointer changes (see app/explain.ts): the support
// tips, the raft, the supports, or the faces steep enough to need holding up at the angle typed.

import type { HighlightDetail } from '../../app/explain'
import { getViewer } from '../workspace/store.svelte'
import { resin } from './resin.svelte'

window.addEventListener('boaty:highlight', (e) => {
  const d = (e as CustomEvent<HighlightDetail | null>).detail
  const v = getViewer()
  if (!v) return
  if (!d) return v.setHighlight(null)
  const sup = resin.supports
  const raftTop = sup.lift > 0 ? sup.raft : 0
  switch (d.show) {
    case 'overhang': {
      const angle = Number(d.value)
      return v.setHighlight({ kind: 'overhang', angle: Number.isFinite(angle) && angle > 0 ? angle : sup.angle })
    }
    case 'tips': {
      const spots = (resin.built ?? resin.result?.support)?.spots
      return v.setHighlight(spots && resin.mode === 'resin' ? { kind: 'tips', points: spots } : null)
    }
    case 'raft':
      return v.setHighlight(raftTop > 0 ? { kind: 'raft', top: raftTop } : null)
    case 'supports':
      return v.setHighlight({ kind: 'supports', above: raftTop })
  }
})
