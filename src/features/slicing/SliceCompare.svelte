<script lang="ts">
  // The current slice next to the one before it: time, filament and cost, plus what settings changed.
  import { printCost } from '../../app/costs.svelte'
  import type { SliceSettings, SliceSummary } from '../../types/slicing'
  import { sl } from './store.svelte'

  const now = $derived(sl.result?.ok ? sl.result.summary : undefined)
  const prev = $derived(sl.previous)

  const words = (k: string) => k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())

  function flat(s: SliceSettings | null): Record<string, string> {
    if (!s) return {}
    const out: Record<string, string> = { Printer: s.machine, Process: s.process, Filament: s.filament }
    for (const [k, v] of Object.entries(s.overrides ?? {})) {
      if (k === 'extra' && v && typeof v === 'object') for (const [ek, ev] of Object.entries(v as Record<string, string>)) out[words(ek)] = String(ev)
      else if (v !== undefined) out[words(k)] = String(v)
    }
    return out
  }

  const changes = $derived.by(() => {
    if (!prev?.settings || !sl.resultSettings) return []
    const a = flat(prev.settings)
    const b = flat(sl.resultSettings)
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])]
    return keys.filter((k) => a[k] !== b[k]).map((k) => ({ k, from: a[k] ?? 'preset', to: b[k] ?? 'preset' }))
  })

  type Row = { label: string; from: number | null; to: number | null; show: (v: number) => string; lowerIsBetter: boolean }
  const hm = (s: number) => {
    const h = Math.floor(s / 3600)
    const m = Math.round((s % 3600) / 60)
    return h ? `${h}h ${m}m` : `${m}m`
  }
  const cost = (s: SliceSummary) => printCost('fdm', s.filamentG, s.printSeconds)?.total ?? null
  const rows = $derived.by((): Row[] => {
    if (!now || !prev) return []
    return [
      { label: 'Time', from: prev.summary.printSeconds, to: now.printSeconds, show: hm, lowerIsBetter: true },
      { label: 'Filament', from: prev.summary.filamentG, to: now.filamentG, show: (v) => `${v.toFixed(1)} g`, lowerIsBetter: true },
      { label: 'Layers', from: prev.summary.layers, to: now.layers, show: (v) => `${v}`, lowerIsBetter: false },
      { label: 'Cost', from: cost(prev.summary), to: cost(now), show: (v) => v.toFixed(2), lowerIsBetter: true },
    ]
  })
  const pctOf = (r: Row) => (r.from && r.to !== null ? ((r.to - r.from) / r.from) * 100 : null)
</script>

{#if now && prev}
  <details class="cmp">
    <summary>Compare with the slice before ({prev.name})</summary>
    <table>
      <tbody>
        {#each rows as r}
          {@const d = pctOf(r)}
          <tr>
            <td class="k">{r.label}</td>
            <td class="mono">{r.from !== null ? r.show(r.from) : '—'}</td>
            <td class="arrow">→</td>
            <td class="mono">{r.to !== null ? r.show(r.to) : '—'}</td>
            <td class="mono d" class:good={d !== null && Math.abs(d) >= 0.5 && r.lowerIsBetter && d < 0} class:bad={d !== null && Math.abs(d) >= 0.5 && r.lowerIsBetter && d > 0}>
              {d === null || Math.abs(d) < 0.5 ? '' : `${d > 0 ? '+' : ''}${d.toFixed(0)}%`}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
    {#if changes.length}
      <p class="hint">What changed:</p>
      <ul>
        {#each changes as c}<li><b>{c.k}</b>: {c.from} → {c.to}</li>{/each}
      </ul>
    {:else if prev.settings && sl.resultSettings}
      <p class="hint">Same settings: the difference comes from the model or its parts.</p>
    {/if}
  </details>
{/if}

<style>
  .cmp {
    margin: 8px 0;
    font-size: 12px;
  }
  summary {
    cursor: pointer;
    color: var(--muted);
    font-size: 11px;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    margin-top: 6px;
  }
  td {
    padding: 2px 4px;
  }
  .k {
    color: var(--muted);
  }
  .arrow {
    color: var(--faint);
  }
  .d {
    text-align: right;
    color: var(--muted);
  }
  .good {
    color: var(--ok);
  }
  .bad {
    color: var(--warn, #f0b429);
  }
  .hint {
    margin: 6px 0 2px;
    font-size: 11px;
    color: var(--faint);
  }
  ul {
    margin: 0;
    padding-left: 16px;
    font-size: 11px;
    color: var(--muted);
    word-break: break-word;
  }
</style>
