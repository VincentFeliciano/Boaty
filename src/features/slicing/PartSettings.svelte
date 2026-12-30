<script lang="ts">
  import { colorsOf } from './store.svelte'
  // Settings for one part of the plate, modifier parts, height ranges, variable layer height, and
  // things to do at a chosen layer (colour changes, pauses, temperature changes, custom G-code).
  import Icon from '../../components/Icon.svelte'
  import { worldTriangles } from '../../engine/geometry/runPrintCheck'
  import { adaptiveLayers } from '../../engine/geometry/adaptive'
  import type { LayerAction, SliceRange } from '../../types/slicing'
  import {
    activeModel,
    addModifier,
    partInfo,
    ROLE_LABEL,
    selectedPart,
    setPartColor, setPartFilament,
    setPartRanges,
    setPartRole,
    setPartSetting,
    ws,
    type PartRole,
  } from '../workspace/store.svelte'
  import { addLayerAction, layerActionsOf, removeLayerAction, sl } from './store.svelte'

  let { baseLayer = 0.2 }: { baseLayer?: number } = $props()

  const part = $derived.by(() => {
    void ws.parts
    void ws.selPart
    const p = selectedPart()
    return p ? { obj: p, ...partInfo(p), settings: { ...(partInfo(p).settings ?? {}) }, ranges: [...(partInfo(p).ranges ?? [])] } : null
  })
  const many = $derived(ws.parts.filter((p) => !p.role).length)
  const actions = $derived(layerActionsOf(activeModel()?.id))
  const previewZ = $derived(sl.preview.ready ? sl.preview.layerZ[sl.preview.layer - 1] : undefined)

  /** Common per-part settings: engine key, label, kind. */
  const FIELDS: { key: string; label: string; unit?: string; type: 'num' | 'pct' | 'sel' | 'bool'; opts?: [string, string][]; min?: number; max?: number; step?: number; modelOnly?: boolean; title?: string }[] = [
    { key: 'sparse_infill_density', label: 'Infill', unit: '%', type: 'pct', min: 0, max: 100, step: 5 },
    {
      key: 'sparse_infill_pattern',
      label: 'Infill pattern',
      type: 'sel',
      opts: [['grid', 'Grid'], ['gyroid', 'Gyroid'], ['cubic', 'Cubic'], ['honeycomb', 'Honeycomb'], ['line', 'Lines'], ['triangles', 'Triangles'], ['adaptivecubic', 'Adaptive cubic'], ['lightning', 'Lightning'], ['zig-zag', 'Zig-zag'], ['concentric', 'Concentric']],
    },
    { key: 'wall_loops', label: 'Walls', type: 'num', min: 0, max: 20, step: 1 },
    { key: 'top_shell_layers', label: 'Top layers', type: 'num', min: 0, max: 30, step: 1 },
    { key: 'bottom_shell_layers', label: 'Bottom layers', type: 'num', min: 0, max: 30, step: 1 },
    { key: 'layer_height', label: 'Layer height', unit: 'mm', type: 'num', min: 0.04, max: 1.2, step: 0.04, modelOnly: true },
    { key: 'enable_support', label: 'Supports', type: 'bool', modelOnly: true, title: 'Supports for this part only' },
    { key: 'fuzzy_skin', label: 'Fuzzy skin', type: 'sel', opts: [['none', 'Off'], ['external', 'Outside walls'], ['all', 'All walls']], title: 'A rough, textured outside. Put a modifier over an area to make only that area fuzzy.' },
    { key: 'ironing_type', label: 'Ironing', type: 'sel', opts: [['no ironing', 'Off'], ['top', 'Top surfaces'], ['topmost', 'Topmost only'], ['solid', 'All solid']] },
  ]
  const fields = $derived(FIELDS.filter((f) => !(f.modelOnly && part?.role)))

  function setField(key: string, type: string, raw: string) {
    if (raw === '') return setPartSetting(key, null)
    if (type === 'pct') return setPartSetting(key, `${Math.max(0, Math.min(100, Number(raw)))}%`)
    setPartSetting(key, raw)
  }
  const shown = (key: string, type: string) => {
    const v = part?.settings[key]
    if (v === undefined) return ''
    return type === 'pct' ? v.replace('%', '') : v
  }

  // Height ranges.
  function editRange(i: number, patch: Partial<SliceRange> & { layer?: string; infill?: string }) {
    if (!part) return
    const list = part.ranges.map((r) => ({ ...r, settings: { ...r.settings } }))
    const r = list[i]!
    if (patch.from !== undefined) r.from = patch.from
    if (patch.to !== undefined) r.to = patch.to
    if (patch.layer !== undefined) {
      if (patch.layer) r.settings.layer_height = patch.layer
      else delete r.settings.layer_height
    }
    if (patch.infill !== undefined) {
      if (patch.infill) r.settings.sparse_infill_density = `${patch.infill}%`
      else delete r.settings.sparse_infill_density
    }
    setPartRanges(list)
  }
  function addRange() {
    if (!part) return
    const last = part.ranges[part.ranges.length - 1]
    const from = last ? last.to : 0
    setPartRanges([...part.ranges, { from, to: from + 5, settings: { layer_height: '0.12' } }])
  }

  // Variable layer height: replaces ranges that only set a layer height.
  let quality = $state(0.6)
  let adaptiveNote = $state<string | null>(null)
  function applyAdaptive() {
    if (!part) return
    const tris = worldTriangles(part.obj).positions
    let min = Infinity
    for (let i = 2; i < tris.length; i += 3) min = Math.min(min, tris[i]!)
    for (let i = 2; i < tris.length; i += 3) tris[i]! -= min
    const base = Number(part.settings.layer_height) || baseLayer
    const bands = adaptiveLayers(tris, Math.max(0.06, +(base * 0.4).toFixed(2)), Math.min(0.32, +(base * 1.4).toFixed(2)), quality)
    const kept = part.ranges.filter((r) => Object.keys(r.settings).some((k) => k !== 'layer_height'))
    setPartRanges([...kept, ...bands.map((b) => ({ from: b.from, to: b.to, settings: { layer_height: b.height.toFixed(2) } }))])
    const hs = bands.map((b) => b.height)
    adaptiveNote = bands.length ? `${bands.length} bands, ${Math.min(...hs).toFixed(2)}–${Math.max(...hs).toFixed(2)} mm layers.` : 'The model has no curves that need thinner layers.'
  }
  function clearAdaptive() {
    if (!part) return
    setPartRanges(part.ranges.filter((r) => Object.keys(r.settings).some((k) => k !== 'layer_height')))
    adaptiveNote = null
  }

  // Layer actions.
  let newKind = $state<LayerAction['kind']>('color')
  let newZ = $state<number | null>(null)
  let newValue = $state('')
  const KIND_LABEL: Partial<Record<LayerAction['kind'], string>> = { color: 'Filament change', pause: 'Pause', temp: 'Nozzle temperature', gcode: 'Custom G-code' }
  const ACTION_LABEL: Record<LayerAction['kind'], string> = { color: 'Filament change', pause: 'Pause', temp: 'Nozzle temperature', gcode: 'Custom G-code', retract: 'Retraction', pa: 'Pressure advance' }
  function addAction() {
    const z = newZ ?? previewZ
    if (!z || !(z > 0)) return
    if (newKind === 'temp' && !(Number(newValue) >= 150 && Number(newValue) <= 450)) return
    addLayerAction({ z, kind: newKind, value: newValue.trim() || undefined })
    newValue = ''
  }

  const several = $derived((ws.parts[ws.selPart]?.pieces ?? 0) > 0)
  /** Prints the part with a filament, and shows it in that filament's colour. */
  function pickFilament(n: number) {
    setPartFilament(n)
    if (colorsOf().length > 1) setPartColor(colorsOf()[n - 1]?.color.toLowerCase() ?? null)
  }
</script>

{#if part}
  <section class="part-settings">
    <h3 class="hud-label row-head">
      {part.role ? ROLE_LABEL[part.role] : many > 1 ? 'This model' : 'Model settings'}
      <span class="dim" title={part.name}>{part.name}</span>
    </h3>

    <label class="field">
      <span>Part type</span>
      <select value={part.role ?? ''} onchange={(e) => setPartRole((e.currentTarget.value || null) as PartRole | null)}>
        <option value="">Printed model</option>
        {#each Object.entries(ROLE_LABEL) as [id, label]}<option value={id}>{label}</option>{/each}
      </select>
    </label>
    {#if part.role === 'support-blocker'}
      <p class="hint small">No supports inside this box.</p>
    {:else if part.role === 'support-enforcer'}
      <p class="hint small">Supports always go inside this box, even with supports off.</p>
    {:else if part.role === 'negative'}
      <p class="hint small">This shape is cut out of the model it overlaps when slicing. The model itself is not changed.</p>
    {:else if part.role === 'modifier'}
      <p class="hint small">Where this box overlaps a model, the model prints with the settings below. Move and size it with the tools.</p>
    {/if}

    {#if !part.role}
      <div class="chips">
        <button class="ghost small" title="A box that changes settings where it overlaps this model" onclick={() => addModifier('modifier')}><Icon name="plus" size={12} />Modifier</button>
        <button class="ghost small" title="A box where supports never go" onclick={() => addModifier('support-blocker')}><Icon name="plus" size={12} />Blocker</button>
        <button class="ghost small" title="A box where supports always go" onclick={() => addModifier('support-enforcer')}><Icon name="plus" size={12} />Enforcer</button>
      </div>
    {/if}

    {#if part.role !== 'support-blocker' && part.role !== 'support-enforcer' && part.role !== 'negative'}
      <div class="grid2">
        {#each fields as f}
          <label class="field" title={f.title ?? ''}>
            <span>{f.label}{#if f.unit}<i>{f.unit}</i>{/if}</span>
            {#if f.type === 'sel'}
              <select value={part.settings[f.key] ?? ''} onchange={(e) => setField(f.key, f.type, e.currentTarget.value)}>
                <option value="">Same as print</option>
                {#each f.opts ?? [] as [v, l]}<option value={v}>{l}</option>{/each}
              </select>
            {:else if f.type === 'bool'}
              <select value={part.settings[f.key] ?? ''} onchange={(e) => setField(f.key, f.type, e.currentTarget.value)}>
                <option value="">Same as print</option>
                <option value="1">On</option>
                <option value="0">Off</option>
              </select>
            {:else}
              <input type="number" min={f.min} max={f.max} step={f.step} placeholder="same" value={shown(f.key, f.type)} onchange={(e) => setField(f.key, f.type, e.currentTarget.value)} />
            {/if}
          </label>
        {/each}
        {#if !part.role}
          <label class="field" title="Which filament prints this part. Add more under Filaments.">
            <span>Filament</span>
            <select value={several ? '' : String(part.filament ?? 1)} onchange={(e) => e.currentTarget.value && pickFilament(Number(e.currentTarget.value))}>
              {#if several}<option value="">Several, as in the file</option>{/if}
              {#each Array(Math.max(colorsOf().length, part.filament ?? 1)) as _, i}<option value={String(i + 1)}>{i + 1}{colorsOf()[i] ? ` · ${colorsOf()[i]!.color}` : ' (not set up)'}</option>{/each}
            </select>
          </label>
        {/if}
      </div>
    {/if}

    {#if !part.role}
      <details class="more" open={part.ranges.length > 0}>
        <summary>Height ranges{part.ranges.length ? ` · ${part.ranges.length}` : ''}</summary>
        <p class="hint small">Different settings between two heights, for example finer layers for a detailed top.</p>
        {#each part.ranges as r, i}
          <div class="range">
            <input type="number" min="0" step="0.5" value={r.from} aria-label="From height" onchange={(e) => editRange(i, { from: Number(e.currentTarget.value) })} />
            <span>–</span>
            <input type="number" min="0" step="0.5" value={r.to} aria-label="To height" onchange={(e) => editRange(i, { to: Number(e.currentTarget.value) })} />
            <span class="u">mm</span>
            <input type="number" min="0.04" max="1.2" step="0.02" placeholder="layer" title="Layer height in this range (mm)" value={r.settings.layer_height ?? ''} onchange={(e) => editRange(i, { layer: e.currentTarget.value })} />
            <input type="number" min="0" max="100" step="5" placeholder="infill %" title="Infill in this range (%)" value={(r.settings.sparse_infill_density ?? '').replace('%', '')} onchange={(e) => editRange(i, { infill: e.currentTarget.value })} />
            <button class="icon-btn" aria-label="Remove range" onclick={() => setPartRanges(part.ranges.filter((_, j) => j !== i))}><Icon name="close" size={11} /></button>
          </div>
        {/each}
        <button class="ghost small" onclick={addRange}><Icon name="plus" size={12} />Add range</button>
      </details>

      <details class="more">
        <summary>Variable layer height</summary>
        <p class="hint small">Thin layers on curves and gentle slopes, thick layers on straight walls: smoother domes and noses without slowing the whole print.</p>
        <label class="field">
          <span>Detail <i>{quality < 0.34 ? 'faster' : quality > 0.66 ? 'smoothest' : 'balanced'}</i></span>
          <input type="range" min="0" max="1" step="0.05" bind:value={quality} />
        </label>
        <div class="chips">
          <button class="ghost small" onclick={applyAdaptive}>Apply</button>
          <button class="ghost small" onclick={clearAdaptive}>Remove</button>
        </div>
        {#if adaptiveNote}<p class="hint small">{adaptiveNote}</p>{/if}
      </details>
    {/if}
  </section>

  <!-- An opened G-code file is shown as it is: layer actions belong to the model's own slices. -->
  {#if !sl.external}
  <section>
    <h3 class="hud-label row-head">At a layer <span class="dim">colour changes, pauses</span></h3>
    {#each actions as a, i}
      <div class="action">
        <span class="mono">{a.z.toFixed(2)} mm</span>
        <span>{ACTION_LABEL[a.kind]}{a.value ? `: ${a.kind === 'temp' ? `${a.value} °C` : a.kind === 'retract' ? `${a.value} mm` : a.kind === 'gcode' ? a.value.split('\n')[0] : a.value}` : ''}</span>
        <button class="icon-btn" aria-label="Remove" onclick={() => removeLayerAction(i)}><Icon name="close" size={11} /></button>
      </div>
    {/each}
    <div class="grid2">
      <label class="field">
        <span>Do</span>
        <select bind:value={newKind}>
          {#each Object.entries(KIND_LABEL) as [k, l]}<option value={k}>{l}</option>{/each}
        </select>
      </label>
      <label class="field">
        <span>At height <i>mm</i></span>
        <input type="number" min="0.1" step="0.2" placeholder={previewZ ? `${previewZ.toFixed(2)} (shown layer)` : 'mm'} value={newZ ?? ''} onchange={(e) => (newZ = e.currentTarget.value ? Number(e.currentTarget.value) : null)} />
      </label>
    </div>
    {#if newKind === 'gcode'}
      <textarea class="gcode mono" rows="3" placeholder="G-code to run, e.g. M117 Halfway" bind:value={newValue}></textarea>
    {:else}
      <label class="field">
        <span>{newKind === 'temp' ? 'Temperature °C' : newKind === 'color' ? 'New colour (shown on the printer)' : 'Note (shown on the printer)'}</span>
        <input type={newKind === 'temp' ? 'number' : 'text'} maxlength="40" bind:value={newValue} />
      </label>
    {/if}
    <button class="ghost small" disabled={!(newZ ?? previewZ)} onclick={addAction}><Icon name="plus" size={12} />Add{previewZ && newZ === null ? ` at ${previewZ.toFixed(2)} mm` : ''}</button>
    <p class="hint small">Tip: slice, drag the layer slider to the layer where the new colour should start, then press Add. Filament changes use M600, which most Marlin and Klipper printers understand.</p>
  </section>
  {/if}
{/if}

<style>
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
  input[type='number'],
  input[type='text'] {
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
    accent-color: var(--accent);
  }
  .grid2 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0 8px;
  }
  .more {
    margin: 2px 0 8px;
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
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin: 6px 0;
  }
  .range,
  .action {
    display: flex;
    align-items: center;
    gap: 4px;
    margin: 4px 0;
    font-size: 11px;
  }
  .range input {
    width: 52px;
  }
  .range .u {
    color: var(--faint);
  }
  .action {
    justify-content: space-between;
    padding: 3px 6px;
    border: 1px solid var(--border-strong);
    border-radius: 6px;
  }
  .action span:nth-child(2) {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .gcode {
    width: 100%;
    box-sizing: border-box;
    font-size: 11px;
    background: var(--bg);
    color: var(--text);
    border: 1px solid var(--border-strong);
    border-radius: 6px;
    padding: 6px;
  }
  .row-head .dim {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 140px;
  }
</style>
