<script lang="ts">
  // Print quality: one-click presets (Draft, Standard, Fine detail, Ultra smooth), smoother curves
  // with variable layer heights on every part, and the clean-up settings (seam, walls, top surfaces,
  // accuracy, strings) that make a print look clean.
  import { worldTriangles } from '../../engine/geometry/runPrintCheck'
  import { adaptiveLayers } from '../../engine/geometry/adaptive'
  import { CLEANUP_GROUPS, CLEANUP_KEYS, QUALITY_PRESETS, type CleanupField, type QualityContext, type QualityId } from '../../../electron/slicing/quality'
  import { setAllPartRanges, ws } from '../workspace/store.svelte'
  import { applyQuality, setExtra, sl } from './store.svelte'

  let { presetVals = {} }: { presetVals?: Record<string, string> } = $props()

  const o = $derived(sl.settings.overrides)
  const extra = $derived(o.extra ?? {})
  const current = $derived<QualityId>(o.quality ?? 'standard')
  const first = (k: string) => {
    const v = Number.parseFloat(presetVals[k]?.split(',')[0] ?? '')
    return Number.isFinite(v) ? v : undefined
  }
  const ctx = $derived<QualityContext>({
    nozzle: first('nozzle_diameter'),
    minLayer: first('min_layer_height'),
    maxLayer: first('max_layer_height'),
    outerWallSpeed: first('outer_wall_speed'),
    outerWallAccel: first('outer_wall_acceleration') || first('default_acceleration'),
  })
  const changed = $derived(CLEANUP_KEYS.filter((k) => k in extra).length)

  // ---- Smooth curves: variable layer height on every part ------------------------------------
  let detail = $state(0.8)
  let curvesNote = $state<string | null>(null)
  const onlyLayer = (r: { settings: Record<string, string> }) => Object.keys(r.settings).every((k) => k === 'layer_height')

  function smoothCurves(min: number, max: number, quality: number) {
    let bandsTotal = 0
    let lo = Infinity
    let hi = 0
    const parts = setAllPartRanges((part, ranges) => {
      const tris = worldTriangles(part).positions
      let bottom = Infinity
      for (let i = 2; i < tris.length; i += 3) bottom = Math.min(bottom, tris[i]!)
      for (let i = 2; i < tris.length; i += 3) tris[i]! -= bottom
      const bands = adaptiveLayers(tris, min, max, quality)
      bandsTotal += bands.length
      for (const b of bands) {
        lo = Math.min(lo, b.height)
        hi = Math.max(hi, b.height)
      }
      return [...ranges.filter((r) => !onlyLayer(r)), ...bands.map((b) => ({ from: b.from, to: b.to, settings: { layer_height: b.height.toFixed(2) } }))]
    })
    curvesNote = !parts
      ? 'Open a model first.'
      : bandsTotal
        ? `Variable layers on ${parts} part${parts === 1 ? '' : 's'}: ${lo.toFixed(2)}–${hi.toFixed(2)} mm.`
        : 'Nothing curved enough to need thinner layers.'
  }
  function removeCurves() {
    setAllPartRanges((_, ranges) => ranges.filter((r) => !onlyLayer(r)))
    curvesNote = null
  }
  /** The thinnest and thickest layers for smoothing, from the layer height in use. */
  function curveRange() {
    const base = Number(o.layerHeight) || first('layer_height') || 0.2
    const lo = Math.max(ctx.minLayer ?? 0.04, +(base * 0.5).toFixed(2))
    const hi = Math.min(ctx.maxLayer ?? 0.32, Math.max(lo, +(base * 1.3).toFixed(2)))
    return { lo, hi }
  }

  function choose(id: QualityId) {
    const hadCurves = o.quality === 'ultra'
    const adaptive = applyQuality(id, ctx)
    if (adaptive) smoothCurves(adaptive.min, adaptive.max, adaptive.quality)
    else if (hadCurves) removeCurves()
  }

  // ---- Clean-up fields -------------------------------------------------------------------
  const shown = (f: CleanupField) => {
    const v = extra[f.key]
    if (v === undefined) return ''
    return f.type === 'pct' ? v.replace('%', '') : v
  }
  const presetOf = (f: CleanupField) => {
    const v = presetVals[f.key]?.split(',')[0]?.trim()
    if (v === undefined || v === '') return 'preset'
    if (f.type === 'bool') return `preset: ${v === '1' || v === 'true' ? 'on' : 'off'}`
    if (f.type === 'sel') return `preset: ${f.opts?.find(([k]) => k === v)?.[1] ?? v}`
    return `${v.replace('%', '')} (preset)`
  }
  function setField(f: CleanupField, raw: string) {
    if (raw === '') return setExtra(f.key, undefined)
    if (f.type === 'num' || f.type === 'pct') {
      const n = Number(raw)
      if (!Number.isFinite(n)) return
      const v = Math.min(f.max ?? n, Math.max(f.min ?? n, n))
      return setExtra(f.key, f.type === 'pct' ? `${v}%` : String(v))
    }
    setExtra(f.key, raw)
  }
  const hasModel = $derived(ws.parts.some((p) => !p.role))
</script>

<section class="quality">
  <h3 class="hud-label row-head">Quality <span class="dim">detail and finish</span></h3>
  <div class="presets" role="radiogroup" aria-label="Quality preset">
    {#each QUALITY_PRESETS as q (q.id)}
      <button class="q" class:on={current === q.id} role="radio" aria-checked={current === q.id} title={q.what} onclick={() => choose(q.id)}>{q.label}</button>
    {/each}
  </div>
  <p class="hint">{QUALITY_PRESETS.find((q) => q.id === current)?.what}</p>
  {#if current !== 'standard'}
    <p class="hint small">
      Set: {o.layerHeight ? `${o.layerHeight} mm layers` : ''}{o.speedOuterWall ? `, outer wall ${o.speedOuterWall} mm/s` : ''}{o.accelOuterWall ? `, ${o.accelOuterWall} mm/s²` : ''}{changed ? `, ${changed} clean-up settings` : ''}. Change any of them below.
    </p>
  {/if}

  <h4 class="sub-head">Smooth curves</h4>
  <p class="hint">Layer lines show most on domes, noses and gentle slopes. This prints those parts with thinner layers and straight walls with thicker ones, on every part of the plate.</p>
  <label class="field slider">
    <span>Detail <i>{detail < 0.34 ? 'faster' : detail > 0.66 ? 'smoothest' : 'balanced'}</i></span>
    <input type="range" min="0" max="1" step="0.05" bind:value={detail} />
  </label>
  <div class="row-btns">
    <button
      class="ghost small"
      disabled={!hasModel}
      onclick={() => {
        const { lo, hi } = curveRange()
        smoothCurves(lo, hi, detail)
      }}>Apply to every part</button
    >
    <button class="ghost small" disabled={!hasModel} onclick={removeCurves}>Remove</button>
  </div>
  {#if curvesNote}<p class="hint small">{curvesNote}</p>{/if}

  <details class="more" open={changed > 0}>
    <summary>Clean-up settings{changed ? ` · ${changed} set` : ''}</summary>
    <p class="hint small">Blank keeps the preset’s value. An honest limit: no slicer can remove layer lines on the sides completely. Thin and variable layers make them much fainter; for a glassy finish, sand or prime afterwards.</p>
    {#each CLEANUP_GROUPS as g (g.title)}
      <h5 class="mini-head">{g.title}</h5>
      <p class="hint small">{g.hint}</p>
      <div class="grid2">
        {#each g.fields as f (f.key)}
          <label class="field" title={f.title}>
            <span>{f.label}{#if f.unit} <i>{f.unit}</i>{/if}</span>
            {#if f.type === 'sel'}
              <select value={shown(f)} onchange={(e) => setField(f, e.currentTarget.value)}>
                <option value="">{presetOf(f)}</option>
                {#each f.opts ?? [] as [v, label] (v)}<option value={v}>{label}</option>{/each}
              </select>
            {:else if f.type === 'bool'}
              <select value={shown(f)} onchange={(e) => setField(f, e.currentTarget.value)}>
                <option value="">{presetOf(f)}</option>
                <option value="1">On</option>
                <option value="0">Off</option>
              </select>
            {:else}
              <input type="number" min={f.min} max={f.max} step={f.step} placeholder={presetOf(f)} value={shown(f)} onchange={(e) => setField(f, e.currentTarget.value.trim())} />
            {/if}
          </label>
        {/each}
      </div>
    {/each}
  </details>
</section>

<style>
  /* The same look as the other Slice panel sections. */
  section {
    padding: 12px 0;
    border-bottom: 1px solid var(--border);
  }
  h3 {
    margin: 0 0 8px;
  }
  .row-head {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .row-head .dim {
    margin-left: auto;
    color: var(--faint);
    font-weight: 400;
    letter-spacing: 0.05em;
    text-transform: none;
  }
  .hint {
    margin: 6px 0;
    font-size: 11px;
    line-height: 1.4;
    color: var(--faint);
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
  .field i {
    font-style: normal;
    color: var(--faint);
    margin-left: 4px;
  }
  select,
  input[type='number'] {
    width: 100%;
    min-width: 0;
    height: 28px;
    padding: 0 6px;
    border-radius: 6px;
    background: var(--bg);
    border: 1px solid var(--border-strong);
    color: var(--text);
    outline: none;
    font: inherit;
    font-size: 12px;
    box-sizing: border-box;
  }
  select:focus,
  input:focus {
    border-color: var(--neon-line);
    box-shadow: var(--glow-sm);
  }
  input::placeholder {
    color: var(--faint);
  }
  select option {
    background: var(--panel);
  }
  input[type='range'] {
    width: 100%;
    accent-color: var(--accent);
  }
  .grid2 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0 8px;
  }
  .sub-head {
    margin: 12px 0 4px;
    font-size: 11px;
    font-weight: 600;
    color: var(--muted);
    text-transform: uppercase;
    letter-spacing: 0.08em;
  }
  .mini-head {
    margin: 12px 0 0;
    font-size: 11px;
    font-weight: 600;
    color: var(--text);
  }
  .more {
    margin: 6px 0 0;
    font-size: 12px;
    color: var(--muted);
  }
  .more summary {
    cursor: pointer;
    padding: 4px 0;
  }
  .more summary:hover {
    color: var(--text);
  }
  .ghost.small {
    height: 26px;
    font-size: 11px;
    padding: 0 8px;
  }
  .presets {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 6px;
    margin-bottom: 4px;
  }
  .q {
    height: 30px;
    padding: 0 8px;
    border-radius: 15px;
    border: 1px solid var(--border-strong);
    background: var(--bg);
    color: var(--text);
    font: inherit;
    font-size: 12px;
    cursor: pointer;
    white-space: nowrap;
  }
  .q:hover {
    border-color: var(--neon-line);
    color: var(--accent);
    box-shadow: var(--glow-sm);
  }
  .q.on {
    border-color: var(--accent);
    color: var(--accent);
    background: color-mix(in srgb, var(--accent) 14%, var(--bg));
    font-weight: 600;
  }
  .row-btns {
    display: flex;
    gap: 6px;
    margin: 4px 0;
  }
</style>
