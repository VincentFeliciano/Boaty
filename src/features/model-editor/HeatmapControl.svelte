<script lang="ts">
  import { HEAT_RAMP_CSS } from '../../engine/geometry/heatmap'
  import { heat, setHeat, setHeatLimit } from '../workspace/heatmap.svelte'
  import { ws } from '../workspace/store.svelte'

  // Painting uses the same colour layer: the heatmap steps aside.
  $effect(() => {
    if (ws.tool === 'paint' && heat.mode !== 'off') heat.mode = 'off'
  })
  const num = (e: Event) => Number((e.currentTarget as HTMLInputElement).value)
</script>

<section>
  <h3 class="hud-label row-head">Heatmap {#if heat.busy}<span class="spinner"></span>{/if}</h3>
  <div class="seg" role="radiogroup" aria-label="Heatmap">
    <button role="radio" aria-checked={heat.mode === 'off'} class:on={heat.mode === 'off'} onclick={() => setHeat('off')}>Off</button>
    <button role="radio" aria-checked={heat.mode === 'overhang'} class:on={heat.mode === 'overhang'} disabled={ws.tool === 'paint'} onclick={() => setHeat('overhang')}>Overhangs</button>
    <button role="radio" aria-checked={heat.mode === 'thickness'} class:on={heat.mode === 'thickness'} disabled={ws.tool === 'paint'} onclick={() => setHeat('thickness')}>Wall thickness</button>
  </div>
  {#if heat.mode !== 'off'}
    <div class="legend">
      <span class="bar" style="background: {HEAT_RAMP_CSS}"></span>
      <span class="ends">
        {#if heat.mode === 'overhang'}<span>20°</span><span>flat ceiling</span>{:else}<span>{Math.max(3, heat.minWall * 5)} mm+</span><span>0 mm</span>{/if}
      </span>
    </div>
    {#if heat.mode === 'overhang'}
      <label class="lim">Needs support past <input class="mono num" type="number" min="20" max="80" step="5" value={heat.limit} onchange={(e) => setHeatLimit('limit', num(e))} />°</label>
      {#if !heat.busy && !heat.error}<p class="hint small">{heat.problemPct < 0.05 ? 'Nothing overhangs past the limit.' : `${heat.problemPct.toFixed(1)}% of the surface overhangs past ${heat.limit}° (steepest ${Math.round(heat.worst)}°).`} Faces on the plate and gentler than 20° aren’t coloured.</p>{/if}
    {:else}
      <label class="lim">Too thin below <input class="mono num" type="number" min="0.1" max="5" step="0.1" value={heat.minWall} onchange={(e) => setHeatLimit('minWall', num(e))} />mm</label>
      {#if !heat.busy && !heat.error}<p class="hint small">{heat.problemPct < 0.05 ? `No walls thinner than ${heat.minWall} mm.` : `${heat.problemPct.toFixed(1)}% of the surface is thinner than ${heat.minWall} mm (thinnest ${heat.worst.toFixed(2)} mm).`}</p>{/if}
    {/if}
    {#if heat.error}<p class="hint small bad">{heat.error}</p>{/if}
  {/if}
</section>

<style>
  .seg {
    display: flex;
    gap: 4px;
  }
  .seg button {
    flex: 1;
    height: 24px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--muted);
    font: inherit;
    font-size: 11px;
    cursor: pointer;
  }
  .seg button.on {
    color: var(--accent);
    border-color: var(--neon-line);
  }
  .seg button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .legend {
    margin-top: 8px;
  }
  .bar {
    display: block;
    height: 8px;
    border-radius: 4px;
  }
  .ends {
    display: flex;
    justify-content: space-between;
    font-size: 10px;
    color: var(--muted);
    margin-top: 2px;
  }
  .lim {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    margin-top: 6px;
  }
  .num {
    width: 56px;
  }
  .bad {
    color: var(--danger);
  }
  .spinner {
    margin-left: 6px;
  }
</style>
