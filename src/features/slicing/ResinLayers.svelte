<script lang="ts">
  import { onDestroy, tick } from 'svelte'
  // Layer preview: zoom, look around, draw or erase pixels, and take out islands.
  import Icon from '../../components/Icon.svelte'
  import { getViewer } from '../workspace/store.svelte'
  import { clickIsland, dabLayers, layerAt, pixelMm, resetView, resin, showLayer, undoLayerEdit, zoomLayer, panLayer } from './resin.svelte'

  const r = $derived(resin.result)
  const s = $derived(resin.settings)
  let tool = $state<'look' | 'erase' | 'draw' | 'island'>('look')
  /** Brush width, mm. */
  let width = $state(0.4)
  /** Layers each stroke reaches, from this one up. */
  let reach = $state(1)
  const big = $derived(resin.layerBig)
  let path = $state<{ x: number; y: number }[]>([])
  let last: { x: number; y: number } | null = null
  let img = $state<HTMLImageElement>()
  let note = $state<string | null>(null)

  onDestroy(() => {
    resin.layerBig = false
    getViewer()?.setPrintedTo(null)
  })
  function follow(on: boolean) {
    resin.cut3d = on
    if (on) showLayer(resin.layer)
    else getViewer()?.setPrintedTo(null)
  }

  const at = (e: MouseEvent) => {
    const b = img!.getBoundingClientRect()
    return { x: (e.clientX - b.left) / b.width, y: (e.clientY - b.top) / b.height }
  }
  function down(e: PointerEvent) {
    if (e.button) return
    e.preventDefault()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    note = null
    const p = at(e)
    if (tool === 'island') {
      const n = clickIsland(p.x, p.y)
      note = n ? `Taken out of ${n} layer${n === 1 ? '' : 's'}.` : 'Nothing lit there.'
      return
    }
    last = p
    if (tool !== 'look') path = [p]
  }
  function move(e: PointerEvent) {
    if (!last) return
    const p = at(e)
    if (tool === 'look') panLayer(last.x - p.x, last.y - p.y)
    else path = [...path, p]
    last = p
  }
  function up() {
    if (last && path.length && tool !== 'look') dabLayers(path, width, tool === 'draw', reach)
    last = null
    path = []
  }
  function wheel(e: WheelEvent) {
    e.preventDefault()
    const p = at(e)
    zoomLayer(e.deltaY < 0 ? 1.3 : 1 / 1.3, p.x, p.y)
  }
  let wrap = $state<HTMLDivElement>()
  // The large view goes in the top layer: the side panel would clip it.
  async function expand(on: boolean) {
    if (!on && wrap?.matches(':popover-open')) wrap.hidePopover()
    resin.layerBig = on
    showLayer(resin.layer)
    await tick()
    if (on) wrap?.showPopover()
  }
  function key(e: KeyboardEvent) {
    if (!big) return
    if (e.key === 'Escape') expand(false)
    else if (e.key === 'ArrowUp' || e.key === 'ArrowRight') showLayer(resin.layer + 1)
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') showLayer(resin.layer - 1)
    else return
    e.preventDefault()
  }
  // Brush width as a share of the picture, for the stroke being drawn.
  const brush = $derived.by(() => {
    void resin.layerUrl
    const v = layerAt()
    return v ? (width / pixelMm()) / (v.scale * v.w) : 0
  })
  const TOOLS = [
    ['look', 'Look', 'Drag to move around, scroll to zoom'],
    ['erase', 'Erase', 'Rub out pixels'],
    ['draw', 'Draw', 'Add pixels'],
    ['island', 'Take out', 'Click an island (or any loose patch) to remove it and everything above that stands only on it'],
  ] as const
</script>

<svelte:window onkeydown={key} />

{#if r && resin.layerUrl}
  <div bind:this={wrap} class:big class="wrap" popover={big ? 'manual' : undefined} role={big ? 'dialog' : undefined} aria-label="Layer preview">
    <div class="bar">
      {#each TOOLS as [id, label, title]}
        <button class:on={tool === id} aria-pressed={tool === id} {title} onclick={() => ((tool = id), (note = null))}>{label}</button>
      {/each}
      <button title="Undo the last layer edit" disabled={!resin.layerEdits} aria-label="Undo layer edit" onclick={undoLayerEdit}><Icon name="undo" size={12} /></button>
      <button title="Whole print" aria-label="Show the whole print" onclick={resetView}><Icon name="fit" size={12} /></button>
      <button title={big ? 'Close (Esc)' : 'Open large'} aria-label={big ? 'Close' : 'Open large'} onclick={() => expand(!big)}><Icon name={big ? 'close' : 'external'} size={12} /></button>
    </div>
    {#if tool === 'erase' || tool === 'draw'}
      <div class="bar opts">
        <label>Brush <input type="number" min="0.05" max="20" step="0.05" bind:value={width} /> mm</label>
        <label title="This layer and the ones above it">on <input type="number" min="1" max="2000" step="1" bind:value={reach} /> layer{reach === 1 ? '' : 's'}</label>
      </div>
    {/if}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="layer" class:look={tool === 'look'} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} onwheel={wheel}>
      <img bind:this={img} src={resin.layerUrl} alt="Layer {resin.layer + 1}" draggable="false" />
      {#if path.length && img}
        <svg viewBox="0 0 1 {img.clientHeight / img.clientWidth}" style:left="{img.offsetLeft}px" style:top="{img.offsetTop}px" style:width="{img.clientWidth}px" style:height="{img.clientHeight}px" aria-hidden="true">
          <polyline points={[...path, path[path.length - 1]!].map((p) => `${p.x},${(p.y * img!.clientHeight) / img!.clientWidth}`).join(' ')} stroke-width={brush} class:erase={tool === 'erase'} />
        </svg>
      {/if}
    </div>
    <label class="slider">
      <span>Layer <b class="mono">{resin.layer + 1}</b> / {r.layers} <i>· {((resin.layer + 1) * s.layerHeight).toFixed(2)} mm{resin.layerZoom > 1 ? ` · ${resin.layerZoom.toFixed(1)}×` : ''}</i></span>
      <input type="range" min="0" max={r.layers - 1} value={resin.layer} oninput={(e) => showLayer(Number(e.currentTarget.value))} />
    </label>
    <label class="follow" title="Cut the 3D view at this layer: printed part solid, the rest faint"><input type="checkbox" checked={resin.cut3d} onchange={(e) => follow(e.currentTarget.checked)} />3D view follows the layer</label>
    {#if note}<p class="note">{note}</p>{/if}
    {#if resin.layerEdits}<p class="note">{resin.layerEdits} layer edit{resin.layerEdits === 1 ? '' : 's'}. Slicing again starts over without them.</p>{/if}
  </div>
{/if}

<style>
  .follow {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    color: var(--muted);
    margin-top: 4px;
  }
  .wrap {
    margin: 10px 0;
  }
  .wrap.big {
    position: fixed;
    inset: 24px;
    width: auto;
    height: auto;
    color: var(--text);
    z-index: 60;
    margin: 0;
    padding: 14px;
    display: flex;
    box-sizing: border-box;
    flex-direction: column;
    border-radius: 12px;
    background: var(--panel, #0c0d10);
    border: 1px solid var(--neon-line);
    box-shadow: 0 20px 80px rgba(0, 0, 0, 0.7);
  }
  .bar {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-bottom: 6px;
  }
  .bar button {
    height: 26px;
    padding: 0 8px;
    border-radius: 6px;
    border: 1px solid var(--border-strong);
    background: var(--bg);
    color: var(--muted);
    font: inherit;
    font-size: 11px;
    cursor: pointer;
  }
  .bar button.on {
    color: var(--text);
    border-color: var(--accent);
  }
  .bar button:disabled {
    opacity: 0.4;
  }
  .opts {
    gap: 12px;
    font-size: 11px;
    color: var(--muted);
  }
  .opts input {
    width: 58px;
    height: 24px;
    padding: 0 4px;
    border-radius: 5px;
    border: 1px solid var(--border-strong);
    background: var(--bg);
    color: var(--text);
    font: inherit;
  }
  .layer {
    position: relative;
    border: 1px solid var(--neon-line);
    border-radius: 8px;
    overflow: hidden;
    background: #0c0d10;
    touch-action: none;
    cursor: crosshair;
  }
  .layer.look {
    cursor: grab;
  }
  .layer img {
    display: block;
    width: 100%;
    user-select: none;
    image-rendering: pixelated;
  }
  .big .layer {
    flex: 1;
    min-height: 0;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .big .layer img {
    width: auto;
    max-width: 100%;
    max-height: 100%;
    min-height: 60%;
    object-fit: fill;
  }
  svg {
    position: absolute;
    pointer-events: none;
  }
  polyline {
    fill: none;
    stroke: rgba(62, 224, 143, 0.7);
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  polyline.erase {
    stroke: rgba(255, 77, 94, 0.7);
  }
  .slider {
    display: block;
    margin-top: 8px;
    font-size: 11px;
    color: var(--muted);
  }
  .slider i {
    font-style: normal;
    color: var(--faint);
  }
  .slider input {
    width: 100%;
  }
  .note {
    margin: 4px 0 0;
    font-size: 11px;
    color: var(--faint);
  }
</style>
