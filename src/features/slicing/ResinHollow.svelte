<script lang="ts">
  // Hollowing: the settings, the layers to go through right away, and the air and drain holes.
  import { onMount } from 'svelte'
  import Icon from '../../components/Icon.svelte'
  import ResinCard from './ResinCard.svelte'
  import { resin, setHollow } from './resin.svelte'
  import { antiSuction, cancelHollow, clearHoles, hideHollow, hollow, hollowStale, layerShape, paintHollowLayer, playHollow, removeHollow, runHollow, showHollowLayer, stopHollow } from './hollow.svelte'
  import { pick, startPick, stopPick } from './resinPick.svelte'
  import { activeModel, getViewer, ws } from '../workspace/store.svelte'

  const h = $derived(resin.hollow)
  const d = $derived(hollow.done)
  const stale = $derived(hollowStale())
  const placing = $derived(pick.kind === 'drain' && ws.tool === 'pin')
  const busy = $derived(hollow.busy || resin.slicing || resin.building)
  const layerMm = $derived(d ? ((hollow.layer + 1) / d.layers) * d.height : 0)

  // How full the inside is, from the bar and the spacing (and back).
  const fill = $derived(h.infill === 'posts' ? 0.785 : 5.03)
  const density = $derived(Math.round(Math.min(0.6, fill * ((h.infillBar ?? 1) / (h.infillCell ?? 6)) ** 2) * 100))
  function setDensity(e: Event) {
    const v = Number((e.currentTarget as HTMLInputElement).value) / 100
    if (v > 0) setHollow('infillCell', Math.round(Math.max(2, Math.min(30, (h.infillBar ?? 1) * Math.sqrt(fill / v))) * 10) / 10)
  }
  function num(key: 'wall' | 'wallTop' | 'diameter' | 'infillBar' | 'solidBase', e: Event, min: number, max: number) {
    const el = e.currentTarget as HTMLInputElement
    const v = Number(el.value)
    if (el.value !== '' && Number.isFinite(v) && v >= min && v <= max) setHollow(key, v)
    else el.value = String(h[key] ?? 0)
  }

  let canvas = $state<HTMLCanvasElement | null>(null)
  $effect(() => {
    void hollow.layer
    void hollow.done
    if (canvas) paintHollowLayer(canvas)
  })

  function togglePlacing() {
    if (placing) {
      stopPick()
      showHollowLayer(hollow.layer)
    } else {
      hideHollow()
      startPick('drain')
    }
  }
  function follow(on: boolean) {
    resin.cut3d = on
    if (on) showHollowLayer(hollow.layer)
    else getViewer()?.setPrintedTo(null)
  }

  onMount(() => {
    if (hollow.done?.cavity && !placing) showHollowLayer(hollow.layer)
    return () => {
      if (pick.kind === 'drain') stopPick()
      hideHollow()
    }
  })
</script>

<ResinCard title="Hollowing" note={h.enabled ? `${h.wall} mm walls` : 'off'} fold="hollow" open>
  <p class="hint">Leaves the inside empty, to save resin and pull less on every layer.</p>
  <div class="grid2">
    <label class="field"><span>{h.wallTop ? 'Wall at the bottom' : 'Wall'} <i>mm</i></span><input type="number" min="0.8" max="10" step="0.1" value={h.wall} onchange={(e) => num('wall', e, 0.8, 10)} /></label>
    <label class="field" title="Walls change evenly from bottom to top. 0 keeps them even."><span>Wall at the top <i>mm, 0 = same</i></span><input type="number" min="0" max="10" step="0.1" value={h.wallTop ?? 0} onchange={(e) => num('wallTop', e, 0, 10)} /></label>
    <label class="field" title="How closely the inside follows the outside. Fine keeps walls most even and takes longer.">
      <span>Precision</span>
      <select value={h.detail ?? 'normal'} onchange={(e) => setHollow('detail', e.currentTarget.value as 'coarse' | 'normal' | 'fine')}>
        <option value="coarse">Coarse</option>
        <option value="normal">Normal</option>
        <option value="fine">Fine</option>
      </select>
    </label>
    <label class="field" title="Keeps this much at the bottom of the model solid, for a heavy or strong foot. 0 hollows all of it."><span>Solid base <i>mm</i></span><input type="number" min="0" max="100" step="0.5" value={h.solidBase ?? 0} onchange={(e) => num('solidBase', e, 0, 100)} /></label>
    <label class="field" title="What holds the walls up from inside. Lattice braces every way and prints without supports; posts stand straight up.">
      <span>Inside</span>
      <select value={h.infill ?? 'none'} onchange={(e) => setHollow('infill', e.currentTarget.value as 'none' | 'lattice' | 'posts')}>
        <option value="none">Empty</option>
        <option value="lattice">Lattice</option>
        <option value="posts">Posts</option>
      </select>
    </label>
    {#if h.infill !== 'none' && h.infill}
      <label class="field"><span>Strut <i>mm</i></span><input type="number" min="0.4" max="3" step="0.1" value={h.infillBar} onchange={(e) => num('infillBar', e, 0.4, 3)} /></label>
    {/if}
  </div>
  {#if h.infill !== 'none' && h.infill}
    <label class="slide"><span>Infill <b class="mono">{density}%</b> <i>one every {h.infillCell} mm</i></span><input type="range" min="2" max="40" step="1" value={density} onchange={setDensity} /></label>
  {/if}

  {#if hollow.busy}
    <div class="bar"><span style:width="{Math.round(hollow.progress * 100)}%"></span></div>
    <button class="ghost wide" onclick={cancelHollow}><span class="spinner"></span>Hollowing {Math.round(hollow.progress * 100)}% · Cancel</button>
  {:else if !d || stale}
    <button class="main wide" disabled={busy || !activeModel()} onclick={runHollow}><Icon name="hollow" size={14} />{stale ? 'Hollow again with these settings' : 'Hollow the model'}</button>
  {/if}
  {#if hollow.error}<p class="err">{hollow.error}</p>{/if}

  {#if d && !d.cavity}
    <p class="err">Nothing is thicker than two {h.wall} mm walls, so it stays solid. Try thinner walls.</p>
  {:else if d}
    <div class="view" class:old={stale}>
      <p class="saved">Saves <b>{(d.savedMm3 / 1000).toFixed(1)} ml</b> of {(d.solidMm3 / 1000).toFixed(1)} ml{d.solidMm3 ? ` (${Math.round((d.savedMm3 / d.solidMm3) * 100)}%)` : ''}</p>
      <div class="pic"><canvas bind:this={canvas} style:aspect-ratio={layerShape()} aria-label="Layer {hollow.layer + 1}: walls white, hollow dark"></canvas></div>
      <label class="slide">
        <span>Layer <b class="mono">{hollow.layer + 1}</b> / {d.layers} <i>{layerMm.toFixed(2)} mm</i></span>
        <input type="range" min="0" max={d.layers - 1} value={hollow.layer} disabled={placing} oninput={(e) => { const n = Number(e.currentTarget.value); stopHollow(); showHollowLayer(n) }} />
      </label>
      <div class="row">
        <button class="ghost" disabled={placing} onclick={() => (hollow.playing ? stopHollow() : playHollow())}><Icon name={hollow.playing ? 'close' : 'play'} size={12} />{hollow.playing ? 'Stop' : 'Play'}</button>
        <label class="check"><input type="checkbox" checked={resin.cut3d} onchange={(e) => follow(e.currentTarget.checked)} />3D view follows</label>
      </div>
    </div>

    <h4>Holes</h4>
    <p class="hint small">Let air in so nothing sucks onto the film, and let resin out after.</p>
    <button class="ghost wide" disabled={busy || stale || hollow.venting} onclick={antiSuction}>{#if hollow.venting}<span class="spinner"></span>Finding the lowest points…{:else}<Icon name="target" size={13} />Anti-suction holes{/if}</button>
    <div class="row">
      <button class="ghost" class:on={placing} disabled={busy || stale} onclick={togglePlacing}>{placing ? 'Done placing' : 'Place holes'}</button>
      <label class="size">Size <input type="number" min="1" max="10" step="0.5" value={h.diameter} aria-label="Hole size in mm" onchange={(e) => num('diameter', e, 1, 10)} /> mm</label>
    </div>
    {#if placing}<p class="hint small">Click anywhere on the model with hollow behind it. Click a hole to take it away.</p>{/if}
    {#if hollow.note}<p class={hollow.noteBad ? 'err' : 'hint small'}>{hollow.note}</p>{/if}
    {#if hollow.holes.length}
      <p class="hint small">{hollow.holes.length} hole{hollow.holes.length === 1 ? '' : 's'} placed. <button class="link" onclick={clearHoles}>Remove all</button></p>
    {:else}
      <label class="check"><input type="checkbox" checked={h.drain} onchange={(e) => setHollow('drain', e.currentTarget.checked)} />Add {h.holes} through the floor when slicing if I place none</label>
      {#if !h.drain}<p class="err">Without holes, uncured resin stays trapped inside and can crack the print.</p>{/if}
    {/if}
  {/if}
  {#if h.enabled && !hollow.busy}
    {#if !d}<p class="hint small">On: the print will be hollow. Hollow it now to see the inside.</p>{/if}
    <button class="link off" onclick={removeHollow}>Make it solid again</button>
  {/if}
</ResinCard>

<style>
  h4 {
    margin: 14px 0 2px;
    font-size: 12px;
    color: var(--text);
  }
  .grid2 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0 8px;
    margin-top: 8px;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-bottom: 8px;
    min-width: 0;
  }
  .field > span {
    font-size: 11px;
    color: var(--muted);
  }
  i {
    font-style: normal;
    color: var(--faint);
  }
  .field input,
  .field select {
    width: 100%;
    height: 30px;
    padding: 0 8px;
    border-radius: 6px;
    border: 1px solid var(--border-strong);
    background: var(--bg);
    color: var(--text);
    font-size: 12px;
  }
  .slide {
    display: block;
    margin: 4px 0 8px;
    font-size: 11px;
    color: var(--muted);
  }
  .slide b {
    color: var(--text);
  }
  .slide input {
    width: 100%;
    accent-color: var(--accent);
  }
  .main,
  .ghost {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 30px;
    padding: 0 12px;
    border-radius: 6px;
    font-size: 12px;
  }
  .main {
    height: 34px;
    border: 1px solid var(--accent);
    background: rgba(var(--accent-rgb), 0.12);
    color: var(--accent);
    font-weight: 600;
  }
  .main:disabled {
    opacity: 0.5;
  }
  .wide {
    width: 100%;
    margin: 4px 0;
  }
  .ghost.on {
    color: var(--accent);
    border-color: var(--neon-line);
  }
  .bar {
    height: 4px;
    margin: 6px 0;
    border-radius: 2px;
    background: var(--surface);
    overflow: hidden;
  }
  .bar span {
    display: block;
    height: 100%;
    background: var(--accent);
  }
  .view {
    margin-top: 10px;
  }
  .view.old {
    opacity: 0.5;
  }
  .saved {
    margin: 0 0 8px;
    font-size: 12px;
    color: var(--muted);
  }
  .saved b {
    color: var(--text);
  }
  .pic {
    display: flex;
    justify-content: center;
    padding: 6px;
    margin-bottom: 8px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: #000;
  }
  canvas {
    display: block;
    width: 100%;
    max-width: 100%;
    max-height: 170px;
    object-fit: contain;
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin: 6px 0;
  }
  .check {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 4px 0;
    font-size: 12px;
    color: var(--muted);
  }
  .size {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--muted);
  }
  .size input {
    width: 52px;
    height: 28px;
    padding: 0 6px;
    border-radius: 6px;
    border: 1px solid var(--border-strong);
    background: var(--bg);
    color: var(--text);
    font-size: 12px;
  }
  .hint {
    margin: 4px 0 0;
    font-size: 12px;
    line-height: 1.45;
    color: var(--muted);
  }
  .hint.small {
    font-size: 11px;
    color: var(--faint);
  }
  .err {
    margin: 6px 0 0;
    font-size: 12px;
    line-height: 1.45;
    color: #ff7a7a;
  }
  .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    font-size: 11px;
    cursor: pointer;
  }
  .off {
    margin-top: 10px;
  }
  .spinner {
    width: 10px;
    height: 10px;
    border: 2px solid rgba(var(--accent-rgb), 0.3);
    border-top-color: var(--accent);
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
