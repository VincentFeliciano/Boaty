<script lang="ts">
  import Icon from '../../components/Icon.svelte'
  import { ws } from '../workspace/store.svelte'
  import { choosePicture, makeLogo, makeRelief, picture } from './picture.svelte'

  let kind = $state<'lithophane' | 'relief' | 'logo'>('lithophane')
  let width = $state(100)
  let minMm = $state(0.8)
  let maxMm = $state(3)
  let border = $state(3)
  let logoH = $state(30)
  let depth = $state(1.2)
  let threshold = $state(50)
  let invert = $state(false)
  let mode = $state<'emboss' | 'engrave' | 'separate' | 'new'>('emboss')
  let place = $state<'top' | 'front'>('top')

  const p = $derived(picture.current)
  const heightMm = $derived(p ? (width * p.raster.h) / p.raster.w : 0)
  const busy = $derived(picture.busy || !!ws.working)
  // A vector or a picture with a clear background is a logo more often than a photo.
  $effect(() => {
    if (p && (p.svg || p.clear) && kind !== 'logo') kind = 'logo'
  })
  $effect(() => {
    if (kind === 'relief' && minMm === 0.8 && maxMm === 3) {
      minMm = 1.5
      maxMm = 4
    }
  })
  function go() {
    if (kind === 'logo') void makeLogo({ heightMm: logoH, depth, threshold: threshold / 100, invert, mode: ws.activeId ? mode : 'new', place })
    else void makeRelief({ mode: kind, widthMm: width, minMm, maxMm, border })
  }
</script>

<div class="pic">
  <div class="head">
    {#if p}
      <img src={p.thumb} alt="" />
      <div class="meta">
        <b title={p.name}>{p.name}</b>
        <span class="hint small mono">{p.raster.w} × {p.raster.h} px{p.svg ? ' · SVG' : ''}</span>
        <button class="link" disabled={busy} onclick={choosePicture}>Choose another…</button>
      </div>
    {:else}
      <button class="ghost wide" disabled={busy} onclick={choosePicture}><Icon name="plus" size={13} />Choose a picture or SVG…</button>
    {/if}
  </div>
  {#if picture.error}<p class="hint small bad">{picture.error}</p>{/if}
  {#if p}
    <div class="seg" role="radiogroup" aria-label="Make">
      <button role="radio" aria-checked={kind === 'lithophane'} class:on={kind === 'lithophane'} title="Dark parts thick, light parts thin: hold it up to a light" onclick={() => (kind = 'lithophane')}>Lithophane</button>
      <button role="radio" aria-checked={kind === 'relief'} class:on={kind === 'relief'} title="Light parts stand up from a base" onclick={() => (kind = 'relief')}>Relief</button>
      <button role="radio" aria-checked={kind === 'logo'} class:on={kind === 'logo'} title="Trace its shapes and make them solid" onclick={() => (kind = 'logo')}>Logo / shape</button>
    </div>
    {#if kind !== 'logo'}
      <div class="opt">
        <label class="lbl">Width <input class="mono num" type="number" min="10" max="400" step="1" bind:value={width} />mm</label>
        <span class="hint small mono">× {heightMm.toFixed(0)} mm</span>
      </div>
      <div class="opt">
        <label class="lbl">{kind === 'lithophane' ? 'Thinnest' : 'Base'} <input class="mono num" type="number" min="0.2" max="20" step="0.1" bind:value={minMm} />mm</label>
        <label class="lbl">{kind === 'lithophane' ? 'Thickest' : 'Top'} <input class="mono num" type="number" min="0.4" max="40" step="0.1" bind:value={maxMm} />mm</label>
      </div>
      <label class="lbl">Frame <input class="mono num" type="number" min="0" max="20" step="0.5" bind:value={border} />mm</label>
      {#if kind === 'lithophane'}<p class="hint small">The raised side faces you and the light goes behind the flat side. Seen from the flat side it is backwards.</p><p class="hint small">Print it standing up at 100% infill with a 0.4 mm nozzle or finer, in white. Around 0.8 to 3 mm suits most lights.</p>{/if}
    {:else}
      <div class="opt">
        <label class="lbl">Height <input class="mono num" type="number" min="2" max="300" step="1" bind:value={logoH} />mm</label>
        <label class="lbl">Depth <input class="mono num" type="number" min="0.2" max="50" step="0.2" bind:value={depth} />mm</label>
      </div>
      <div class="opt">
        <label class="lbl slide" title="How dark (or, for a picture with a clear background, how solid) a pixel must be to count">Threshold <input type="range" min="5" max="95" step="1" bind:value={threshold} /><span class="mono">{threshold}%</span></label>
        <label class="chk"><input type="checkbox" bind:checked={invert} />Invert</label>
      </div>
      <div class="seg" role="radiogroup" aria-label="Where">
        <button role="radio" aria-checked={mode === 'emboss'} class:on={mode === 'emboss'} disabled={!ws.activeId} onclick={() => (mode = 'emboss')}>Raised</button>
        <button role="radio" aria-checked={mode === 'engrave'} class:on={mode === 'engrave'} disabled={!ws.activeId} onclick={() => (mode = 'engrave')}>Engraved</button>
        <button role="radio" aria-checked={mode === 'separate'} class:on={mode === 'separate'} disabled={!ws.activeId} onclick={() => (mode = 'separate')}>Own part</button>
        <button role="radio" aria-checked={mode === 'new' || !ws.activeId} class:on={mode === 'new' || !ws.activeId} onclick={() => (mode = 'new')}>New model</button>
      </div>
      {#if (mode === 'emboss' || mode === 'engrave') && ws.activeId}
        <div class="seg" role="radiogroup" aria-label="Side">
          <button role="radio" aria-checked={place === 'top'} class:on={place === 'top'} onclick={() => (place = 'top')}>On top</button>
          <button role="radio" aria-checked={place === 'front'} class:on={place === 'front'} onclick={() => (place = 'front')}>On front</button>
        </div>
      {/if}
      <p class="hint small">{p.clear ? 'Traced by its solid (non-see-through) parts.' : 'Traced by its dark parts; Invert traces the light ones.'}</p>
    {/if}
    <button class="primary sm" disabled={busy} onclick={go}>
      {#if picture.busy}<span class="spinner"></span>Working…{:else}<Icon name="plus" size={13} />{kind === 'logo' ? (mode === 'new' || !ws.activeId ? 'Make model' : 'Apply to part') : `Make ${kind}`}{/if}
    </button>
  {/if}
</div>

<style>
  .pic {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: rgba(var(--accent-rgb), 0.04);
  }
  .head {
    display: flex;
    gap: 10px;
    align-items: center;
  }
  img {
    width: 56px;
    height: 56px;
    object-fit: contain;
    background: repeating-conic-gradient(#2a2d33 0 25%, #1f2227 0 50%) 0 0 / 10px 10px;
    border-radius: 6px;
    border: 1px solid var(--border);
  }
  .meta {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .meta b {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12px;
  }
  .meta .link {
    align-self: flex-start;
  }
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
    opacity: 0.45;
    cursor: default;
  }
  .opt {
    display: flex;
    gap: 10px;
    align-items: center;
    flex-wrap: wrap;
  }
  .lbl {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: 11px;
    color: var(--muted);
  }
  .chk {
    display: flex;
    align-items: center;
    gap: 4px;
    font-size: 11px;
  }
  .num {
    width: 58px;
  }
  .slide input {
    width: 90px;
  }
  .bad {
    color: var(--danger);
  }
  .primary.sm {
    align-self: flex-start;
  }
</style>
