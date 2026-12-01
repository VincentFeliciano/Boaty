<script lang="ts">
  // Get a model ready for resin: one click, or choose between the best ways up.
  import Icon from '../../components/Icon.svelte'
  import { ORIENT_GOALS, type CleanSide, type OrientGoal } from '../../engine/resin/orient'
  import { activeModel } from '../workspace/store.svelte'
  import { autoPrepare, orientForResin, pickOrientation, resin, setOrientGoal } from './resin.svelte'

  const o = $derived(resin.orient)
  const busy = $derived(o.busy || resin.slicing || !!resin.auto)
  const cm2 = (a: number) => (a / 100).toFixed(a < 1000 ? 1 : 0)
  const SIDES: [CleanSide, string][] = [
    ['none', 'No preference'],
    ['front', 'Front'],
    ['back', 'Back'],
    ['left', 'Left'],
    ['right', 'Right'],
    ['top', 'Top'],
    ['bottom', 'Bottom'],
  ]
</script>

<section>
  <h3 class="hud-label">Get it ready</h3>
  <button class="primary wide" disabled={!activeModel() || busy} onclick={autoPrepare} title="Turns the model the best way up, adds supports, clears islands and slices">
    {#if resin.auto}<span class="spinner"></span>{resin.auto}{:else}<Icon name="layers" size={15} />Orient, support and slice{/if}
  </button>
  <div class="grid2">
    <label class="field">
      <span>Best way up for</span>
      <select value={o.goal} disabled={busy} onchange={(e) => setOrientGoal(e.currentTarget.value as OrientGoal)}>
        {#each Object.entries(ORIENT_GOALS) as [id, g]}<option value={id}>{g.label}</option>{/each}
      </select>
    </label>
    <label class="field" title="Keeps support marks off this side of the model, as it stands now">
      <span>Keep this side clean</span>
      <select value={o.clean} disabled={busy} onchange={(e) => (resin.orient.clean = e.currentTarget.value as CleanSide)}>
        {#each SIDES as [id, label]}<option value={id}>{label}</option>{/each}
      </select>
    </label>
  </div>
  <p class="hint small">{ORIENT_GOALS[o.goal].what}</p>
  <button class="ghost wide" disabled={!activeModel() || busy} onclick={orientForResin}>
    {#if o.busy}<span class="spinner"></span>Trying over 250 ways up…{:else}<Icon name="rotate" size={14} />Auto-orient only{/if}
  </button>
  {#if o.error}<p class="err">{o.error}</p>{/if}
  {#if o.choices.length && o.now}
    <table>
      <thead><tr><th></th><th title="Surface hanging flatter than 45°">Overhang<i>cm²</i></th><th title="Places that start in mid-air">Starts</th><th title="Largest layer, which sets the pull on the film">Layer<i>cm²</i></th><th>Tall<i>mm</i></th></tr></thead>
      <tbody>
        {#each o.choices as c, i}
          <tr class:on={o.picked === i}>
            <td><button disabled={busy} aria-pressed={o.picked === i} onclick={() => pickOrientation(i)}>{i === 0 ? 'Best' : `No. ${i + 1}`}</button></td>
            <td>{cm2(c.overhang)}</td><td>{c.starts}</td><td>{cm2(c.peak)}</td><td class:bad={!c.fits} title={c.fits ? '' : "Doesn't fit this printer"}>{c.height.toFixed(0)}</td>
          </tr>
        {/each}
        <tr class:on={o.picked === -1}>
          <td><button disabled={busy} aria-pressed={o.picked === -1} onclick={() => pickOrientation(-1)}>Before</button></td>
          <td>{cm2(o.now.overhang)}</td><td>{o.now.starts}</td><td>{cm2(o.now.peak)}</td><td>{o.now.height.toFixed(0)}</td>
        </tr>
      </tbody>
    </table>
    {#if !o.choices[0]!.fits}<p class="err">It doesn’t fit this printer any way up. Scale it down or cut it.</p>{/if}
  {/if}
</section>

<style>
  section {
    padding: 12px 0;
    border-bottom: 1px solid var(--border);
  }
  h3 {
    margin: 0 0 8px;
  }
  .wide {
    width: 100%;
    margin-bottom: 10px;
  }
  .primary.wide {
    height: 36px;
  }
  .grid2 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0 8px;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }
  .field > span {
    font-size: 11px;
    color: var(--muted);
  }
  select {
    width: 100%;
    min-width: 0;
    height: 28px;
    padding: 0 6px;
    border-radius: 6px;
    background: var(--bg);
    border: 1px solid var(--border-strong);
    color: var(--text);
    font: inherit;
    font-size: 12px;
  }
  .hint {
    margin: 6px 0 8px;
    font-size: 11px;
    line-height: 1.4;
    color: var(--faint);
  }
  .err {
    font-size: 12px;
    color: var(--danger, #ff6b6b);
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 11px;
    font-variant-numeric: tabular-nums;
  }
  th {
    font-weight: 400;
    color: var(--faint);
    text-align: right;
    padding: 2px 4px;
  }
  th i {
    display: block;
    font-style: normal;
    font-size: 10px;
  }
  td {
    text-align: right;
    padding: 3px 4px;
    border-top: 1px solid var(--border);
    color: var(--muted);
  }
  td:first-child {
    text-align: left;
  }
  td.bad {
    color: var(--danger, #ff6b6b);
  }
  tr.on td {
    color: var(--text);
    background: color-mix(in srgb, var(--accent) 10%, transparent);
  }
  td button {
    padding: 2px 8px;
    border-radius: 10px;
    border: 1px solid var(--border-strong);
    background: var(--bg);
    color: var(--text);
    font: inherit;
    cursor: pointer;
  }
  tr.on td button {
    border-color: var(--accent);
    color: var(--accent);
  }
</style>
