<script lang="ts">
  // Will it print? The score, why it lost points, and how each layer's area changes.
  import { clearVents, drainCups, resin, showLayer } from './resin.svelte'

  const r = $derived(resin.result)
  const c = $derived(r?.check)
  const W = 260
  const H = 54
  const graph = $derived.by(() => {
    if (!r?.areas.length) return null
    const top = Math.max(...r.areas, 1)
    // One point per pixel: the largest layer in each slice of the print.
    const pts: string[] = []
    for (let x = 0; x < W; x++) {
      const a = Math.floor((x / W) * r.areas.length)
      const b = Math.max(a + 1, Math.floor(((x + 1) / W) * r.areas.length))
      let m = 0
      for (let i = a; i < b; i++) m = Math.max(m, r.areas[i]!)
      pts.push(`${x},${(H - (m / top) * (H - 4)).toFixed(1)}`)
    }
    return { line: pts.join(' '), top }
  })
  function seek(e: MouseEvent) {
    if (!r) return
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect()
    showLayer(((e.clientX - box.left) / box.width) * r.layers)
  }
</script>

{#if r && c}
  <div class="check">
    <div class="head">
      <b class="score" class:mid={c.score < 85} class:low={c.score < 60}>{c.score}</b>
      <span>{c.score >= 85 ? 'Ready to print' : c.score >= 60 ? 'Printable, with risks' : 'Likely to fail'}<i>printability, out of 100</i></span>
    </div>
    <ul>
      {#each c.findings as f}
        <li class={f.level}>
          {f.text}
          {#if f.layer !== undefined}<button onclick={() => showLayer(f.layer!)}>Layer {f.layer + 1}</button>{/if}
        </li>
      {/each}
    </ul>
    {#if r.cups.length}
      <button class="ghost drain" disabled={resin.venting || resin.slicing} onclick={drainCups} title="Drills a {resin.hollow.diameter} mm hole from each hollow through the nearest wall, then slices again">{#if resin.venting}<span class="spinner"></span>{/if}Add drain holes ({resin.hollow.diameter} mm)</button>
    {/if}
    {#if resin.vents}<p class="cap">{resin.vents} drain hole{resin.vents === 1 ? '' : 's'} added. <button class="lnk" onclick={clearVents}>Remove</button></p>{/if}
    {#if resin.ventNote}<p class="cap">{resin.ventNote}</p>{/if}
    {#if graph}
      <button class="graph" onclick={seek} title="Area of each layer, bottom to top. Click to show that layer.">
        <svg viewBox="0 0 {W} {H}" preserveAspectRatio="none" aria-hidden="true">
          <polyline points="0,{H} {graph.line} {W},{H}" />
          <line x1={(resin.layer / r.layers) * W} x2={(resin.layer / r.layers) * W} y1="0" y2={H} />
        </svg>
      </button>
      <p class="cap">Layer area, bottom to top · up to {(graph.top / 100).toFixed(1)} cm²</p>
    {/if}
  </div>
{/if}

<style>
  .check {
    margin: 10px 0;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 13px;
    color: var(--text);
  }
  .head i {
    display: block;
    font-style: normal;
    font-size: 11px;
    color: var(--faint);
  }
  .score {
    font-size: 26px;
    font-variant-numeric: tabular-nums;
    color: #3ee08f;
  }
  .score.mid {
    color: #f0b429;
  }
  .score.low {
    color: #ff6b6b;
  }
  ul {
    list-style: none;
    margin: 8px 0;
    padding: 0;
  }
  li {
    position: relative;
    padding: 3px 0 3px 14px;
    font-size: 11px;
    line-height: 1.45;
    color: var(--muted);
  }
  li::before {
    content: '';
    position: absolute;
    left: 0;
    top: 8px;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: #3ee08f;
  }
  li.warn::before {
    background: #f0b429;
  }
  li.bad::before {
    background: #ff6b6b;
  }
  li.warn,
  li.bad {
    color: var(--text);
  }
  .drain {
    width: 100%;
    margin-bottom: 8px;
  }
  .lnk,
  li button {
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    font: inherit;
    cursor: pointer;
  }
  .graph {
    display: block;
    width: 100%;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg);
    cursor: crosshair;
    overflow: hidden;
  }
  svg {
    display: block;
    width: 100%;
    height: 54px;
  }
  polyline {
    fill: color-mix(in srgb, var(--accent) 22%, transparent);
    stroke: var(--accent);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }
  line {
    stroke: #ff3df2;
    vector-effect: non-scaling-stroke;
  }
  .cap {
    margin: 4px 0 0;
    font-size: 10px;
    color: var(--faint);
  }
</style>
