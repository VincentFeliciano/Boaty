<script lang="ts">
  // Bed adhesion: keeps prints from warping or peeling off the bed. One-click presets (mouse ears,
  // brim, strong grip, raft), a suggestion for this part and plastic, the brim, skirt and raft
  // settings, and the finer ones (ear corners, first-layer grip, skirt, raft).
  import type { BrimType, SkirtMode, SliceOverrides } from '../../types/slicing'
  import { OVERRIDE_LIMITS, overrideProblem } from '../../../electron/slicing/presets'
  import { ADHESION_GROUPS, ADHESION_KEYS, ADHESION_PRESETS, suggestAdhesion, type AdhesionId } from '../../../electron/slicing/adhesion'
  import type { CleanupField } from '../../../electron/slicing/quality'
  import { ws } from '../workspace/store.svelte'
  import { applyAdhesion, setExtra, setOverride, sl } from './store.svelte'

  let { presetVals = {} }: { presetVals?: Record<string, string> } = $props()

  const o = $derived(sl.settings.overrides)
  const extra = $derived(o.extra ?? {})
  const current = $derived<AdhesionId>(o.adhesion ?? 'standard')
  const pv = (k: string) => presetVals[k]?.split(',')[0]?.trim()
  const pnum = (k: string) => {
    const v = Number.parseFloat(pv(k) ?? '')
    return Number.isFinite(v) ? v : undefined
  }
  const material = $derived(pv('filament_type'))
  const ctx = $derived({ material, firstLayerSpeed: pnum('initial_layer_speed') })
  const suggestion = $derived(suggestAdhesion(material, ws.stats?.size))
  const changed = $derived(ADHESION_KEYS.filter((k) => k in extra).length)

  const BRIM_ENGINE: Record<string, BrimType> = { no_brim: 'none', outer_only: 'outer', inner_only: 'inner', outer_and_inner: 'both', auto_brim: 'auto', brim_ears: 'ears' }
  const BRIM_LABEL: Record<BrimType, string> = { none: 'None', outer: 'Outside', inner: 'Inside holes', both: 'Outside and inside', auto: 'Auto', ears: 'Mouse ears' }
  const brimType = $derived<BrimType | undefined>(o.brimType ?? (o.brim === undefined ? undefined : o.brim ? 'outer' : 'none'))
  const presetBrim = $derived(BRIM_ENGINE[pv('brim_type') ?? ''])
  const effBrim = $derived(brimType ?? presetBrim)
  const presetWidth = $derived(pnum('brim_width'))
  /** The width a slice will really use (Boaty never sends a 0 mm brim). */
  const widthHint = $derived(
    o.brimWidth !== undefined ? '' : presetWidth && presetWidth > 0 ? `${presetWidth} (preset)` : effBrim && effBrim !== 'none' && effBrim !== 'auto' ? `${effBrim === 'ears' ? 6 : 5} (preset is 0)` : 'preset',
  )
  const skirtPreset = $derived(pnum('skirt_loops'))
  const presetSkirtLabel = $derived(pv('draft_shield') === 'enabled' ? 'Draft shield' : skirtPreset === undefined ? '' : skirtPreset > 0 ? `${skirtPreset} loop${skirtPreset === 1 ? '' : 's'}` : 'none')

  function setBrim(t: BrimType | undefined) {
    setOverride('brim', undefined)
    setOverride('brimType', t)
  }
  type NumKey = 'brimWidth' | 'brimGap' | 'skirtLoops' | 'skirtDistance' | 'skirtHeight' | 'raftLayers'
  let rangeMsg = $state<string | null>(null)
  function setNum(key: NumKey, e: Event) {
    const el = e.currentTarget as HTMLInputElement
    const raw = el.value.trim()
    const v = raw === '' ? undefined : Number(raw)
    const problem = v === undefined ? null : overrideProblem(key, v)
    if (problem) {
      el.value = o[key] === undefined ? '' : String(o[key])
      rangeMsg = `${problem} Kept ${o[key] === undefined ? 'the preset value' : `${o[key]}`}.`
      return
    }
    rangeMsg = null
    setOverride(key, v as SliceOverrides[NumKey])
  }
  const lim = (k: NumKey) => OVERRIDE_LIMITS[k]

  // ---- Finer settings (raw engine keys) ---------------------------------------------------
  const shown = (f: CleanupField) => {
    const v = extra[f.key]
    if (v === undefined) return ''
    return f.type === 'pct' ? v.replace('%', '') : v
  }
  const presetOf = (f: CleanupField) => {
    const v = pv(f.key)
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
</script>

<section class="adhesion">
  <h3 class="hud-label row-head">Bed adhesion <span class="dim">stop warping and peeling</span></h3>
  <div class="presets" role="radiogroup" aria-label="Bed adhesion preset">
    {#each ADHESION_PRESETS as a (a.id)}
      <button class="q" class:on={current === a.id} class:wide={a.id === 'standard'} role="radio" aria-checked={current === a.id} title={a.what} onclick={() => applyAdhesion(a.id, ctx)}
        >{a.label}{#if suggestion?.id === a.id}<span class="tag">suggested</span>{/if}</button
      >
    {/each}
  </div>
  <p class="hint">{ADHESION_PRESETS.find((a) => a.id === current)?.what}</p>
  {#if suggestion && suggestion.id !== current}
    <p class="hint small suggest">Suggested: <b>{ADHESION_PRESETS.find((a) => a.id === suggestion.id)?.label}</b>. {suggestion.why}</p>
  {/if}

  <h4 class="sub-head">Brim</h4>
  <div class="grid2">
    <label class="field" title="A brim is a flat ring printed around the bottom of the part, joined to it, so the edges have more to hold on with. Mouse ears are small pads under sharp corners only.">
      <span>Brim</span>
      <select value={brimType ?? ''} onchange={(e) => setBrim((e.currentTarget.value || undefined) as BrimType | undefined)}>
        <option value="">{presetBrim ? `Preset: ${BRIM_LABEL[presetBrim]}` : 'Preset'}</option>
        {#each Object.entries(BRIM_LABEL) as [v, label] (v)}<option value={v}>{label}</option>{/each}
      </select>
    </label>
    <label class="field" title={effBrim === 'ears' ? 'How big each mouse ear is (its radius).' : 'How far the brim reaches out from the part. 3–5 mm for most parts; 8–15 mm for big flat parts or ABS.'}>
      <span>{effBrim === 'ears' ? 'Ear size' : 'Brim width'} <i>mm</i></span>
      <input type="number" min={lim('brimWidth')?.min} max={lim('brimWidth')?.max} step="0.5" placeholder={widthHint} disabled={effBrim === 'none'} value={o.brimWidth ?? ''} onchange={(e) => setNum('brimWidth', e)} />
    </label>
    <label class="field" title="Space between the brim and the part. 0 holds hardest but is harder to remove; 0.1–0.2 peels off cleanly.">
      <span>Brim gap <i>mm</i></span>
      <input type="number" min="0" max="2" step="0.05" placeholder={pv('brim_object_gap') ? `${pv('brim_object_gap')} (preset)` : 'preset'} disabled={effBrim === 'none'} value={o.brimGap ?? ''} onchange={(e) => setNum('brimGap', e)} />
    </label>
    <label class="field" title="Layers of raft printed under the part. 0 means no raft.">
      <span>Raft <i>layers</i></span>
      <input type="number" min="0" max="20" step="1" placeholder={pv('raft_layers') ? `${pv('raft_layers')} (preset)` : 'preset'} value={o.raftLayers ?? ''} onchange={(e) => setNum('raftLayers', e)} />
    </label>
  </div>

  <h4 class="sub-head">Skirt</h4>
  <div class="grid2">
    <label class="field" title="A skirt is a loop around the part that primes the nozzle. A draft shield is a skirt as tall as the part that keeps drafts off ABS and ASA.">
      <span>Skirt</span>
      <select value={o.skirt ?? ''} onchange={(e) => setOverride('skirt', (e.currentTarget.value || undefined) as SkirtMode | undefined)}>
        <option value="">{presetSkirtLabel ? `Preset: ${presetSkirtLabel}` : 'Preset'}</option>
        <option value="off">None</option>
        <option value="skirt">Skirt</option>
        <option value="shield">Draft shield (full height)</option>
      </select>
    </label>
    <label class="field">
      <span>Skirt loops</span>
      <input type="number" min="1" max="20" step="1" placeholder={skirtPreset ? `${skirtPreset} (preset)` : '1'} disabled={o.skirt === 'off'} value={o.skirtLoops ?? ''} onchange={(e) => setNum('skirtLoops', e)} />
    </label>
    <label class="field" title="Space between the skirt and the part">
      <span>Skirt distance <i>mm</i></span>
      <input type="number" min="0" max="60" step="0.5" placeholder={pv('skirt_distance') ? `${pv('skirt_distance')} (preset)` : 'preset'} disabled={o.skirt === 'off'} value={o.skirtDistance ?? ''} onchange={(e) => setNum('skirtDistance', e)} />
    </label>
    <label class="field">
      <span>Skirt height <i>layers</i></span>
      <input type="number" min="1" max="100" step="1" placeholder={pv('skirt_height') ? `${pv('skirt_height')} (preset)` : 'preset'} disabled={o.skirt === 'off' || o.skirt === 'shield'} value={o.skirtHeight ?? ''} onchange={(e) => setNum('skirtHeight', e)} />
    </label>
  </div>
  {#if o.skirt !== undefined && o.skirt !== 'off' && o.skirtLoops === undefined && !skirtPreset}<p class="hint small">The preset has no skirt loops, so 1 loop is used.</p>{/if}
  {#if rangeMsg}<p class="hint small warn">{rangeMsg}</p>{/if}

  <details class="more" open={changed > 0}>
    <summary>More adhesion settings{changed ? ` · ${changed} set` : ''}</summary>
    <p class="hint small">Blank keeps the preset’s value. Settings help, but so does the bed: clean it with dish soap or isopropyl alcohol (no finger grease), level it, and keep drafts and cold air off the print.</p>
    {#each ADHESION_GROUPS as g (g.title)}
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
  /* The same look as the Quality section. */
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
  .hint.warn {
    color: var(--warn, #e0a030);
  }
  .suggest b {
    color: var(--accent);
    font-weight: 600;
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
  select:disabled,
  input:disabled {
    opacity: 0.5;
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
  .presets {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 6px;
    margin-bottom: 4px;
  }
  .q {
    position: relative;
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
  .q.wide {
    grid-column: 1 / -1;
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
  .tag {
    margin-left: 6px;
    padding: 0 5px;
    border-radius: 6px;
    font-size: 9px;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--bg);
    background: var(--accent);
  }
</style>
