<script lang="ts">
  // One-click boosts: stick harder to the plate, or hold the model up more. Click again to undo.
  import ResinCard from './ResinCard.svelte'
  import { BOOSTS, type Boost } from '../../engine/resin/boosts'
  import { boostOn, resin, toggleBoost } from './resin.svelte'

  const busy = $derived(resin.slicing || resin.building || resin.orient.busy || !!resin.auto)
  const on = $derived.by(() => {
    void resin.settings
    void resin.supports
    void resin.boosts
    return { adhesion: boostOn('adhesion'), support: boostOn('support') } as Record<Boost, boolean>
  })
  const names: Record<string, string> = {
    bottomLayers: 'bottom layers',
    bottomExposure: 'bottom exposure|s',
    transitionLayers: 'step-down layers',
    bottomLiftSpeed: 'bottom lift|mm/min',
    raft: 'raft|mm',
    raftMargin: 'raft margin|mm',
    spacing: 'spacing|mm',
    tip: 'tip|mm',
    angle: 'supports below|°',
    shaft: 'shaft|mm',
    brace: 'braces',
    anchors: 'anchors',
    edges: 'edge supports',
    autoIslands: 'island check',
  }
  /** "bottom layers 5 → 8" for what a boost that is on changed. */
  function changed(b: Boost): string {
    const x = resin.boosts[b]
    if (!x) return ''
    const list: string[] = []
    const add = (from: Record<string, unknown>, to: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(to)) {
        const [name, unit = ''] = (names[k] ?? k).split('|')
        list.push(typeof v === 'boolean' ? `${name} on` : `${name} ${from[k]} → ${v}${unit === '°' ? '°' : unit ? ' ' + unit : ''}`)
      }
    }
    add(x.before.settings, x.after.settings)
    add(x.before.supports, x.after.supports)
    return list.join(' · ')
  }
</script>

<ResinCard title="Boosts" note={[on.adhesion && 'adhesion', on.support && 'support'].filter(Boolean).join(' + ') || 'off'}>
  <p class="hint">Need a print to stick or to hold up better? One click tweaks the settings for it. Click again to put them back.</p>
  <div class="row" role="group" aria-label="Boosts">
    {#each Object.entries(BOOSTS) as [id, b]}
      <button class="unit" class:on={on[id as Boost]} aria-pressed={on[id as Boost]} disabled={busy} title={b.what} onclick={() => toggleBoost(id as Boost)}>{b.label}</button>
    {/each}
  </div>
  {#each Object.keys(BOOSTS) as id}
    {#if on[id as Boost]}<p class="hint small"><b>{BOOSTS[id as Boost].label}:</b> {changed(id as Boost)}</p>{/if}
  {/each}
  {#if on.support && !resin.supports.enabled}<p class="hint small">Supports are off: turn them on in the Supports step for this to count.</p>{/if}
</ResinCard>

<style>
  .row {
    display: flex;
    gap: 6px;
    margin: 6px 0 8px;
  }
  .unit {
    flex: 1 1 0;
    height: 30px;
    padding: 0 9px;
    border-radius: 15px;
    border: 1px solid var(--border-strong);
    background: var(--bg);
    color: var(--text);
    font: inherit;
    font-size: 12px;
    cursor: pointer;
  }
  .unit:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .unit.on {
    border-color: var(--accent);
    color: var(--accent);
    background: color-mix(in srgb, var(--accent) 14%, var(--bg));
  }
  .hint {
    margin: 6px 0 8px;
    font-size: 11px;
    line-height: 1.4;
    color: var(--faint);
  }
  .hint.small {
    margin: 4px 0;
  }
  .hint b {
    color: var(--muted);
    font-weight: 500;
  }
</style>
