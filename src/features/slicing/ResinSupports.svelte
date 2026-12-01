<script lang="ts">
  // Resin supports and rafts: presets, saved set-ups, and every setting behind them.
  import Icon from '../../components/Icon.svelte'
  import { PATTERNS, WEAVES, type OrganicPattern, type Weave } from '../../engine/resin/organic'
  import { FILLS, type WebFill } from '../../engine/resin/web'
  import { RAFT_TYPES, type RaftType } from '../../engine/resin/rafts'
  import { SUPPORT_PRESETS, type SupportPreset, type SupportSettings } from '../../engine/resin/supports'
  import { activeModel, ws } from '../workspace/store.svelte'
  import { applySupportPreset, applySupportProfile, clearIslandSupports, deleteSupportProfile, resetSupports, resin, saveSupportProfile, setSupport, supportPresetOf } from './resin.svelte'
  import { automaticSupports, clearPicks, editSupports, pick, startPick, stopPick, undoPick, type PickKind } from './resinPick.svelte'

  const sup = $derived(resin.supports)
  const preset = $derived(supportPresetOf(sup))
  const lattice = $derived(['waffle', 'cross', 'honeycomb', 'beams', 'holes'].includes(sup.raftType))
  let name = $state('')
  const placed = $derived(pick.modelId === ws.activeId ? { support: pick.supports.length, block: pick.blocks.length, only: pick.only } : { support: 0, block: 0, only: false })
  const picking = (k: PickKind) => pick.kind === k && ws.tool === 'pin'
  const toggle = (k: PickKind) => (picking(k) ? stopPick() : startPick(k))

  type NumKey = { [K in keyof SupportSettings]-?: NonNullable<SupportSettings[K]> extends number ? K : never }[keyof SupportSettings]
  type BoolKey = { [K in keyof SupportSettings]-?: NonNullable<SupportSettings[K]> extends boolean ? K : never }[keyof SupportSettings]
  function num(key: NumKey, e: Event, min: number, max: number) {
    const el = e.currentTarget as HTMLInputElement
    const v = Number(el.value)
    if (el.value.trim() !== '' && Number.isFinite(v) && v >= min && v <= max) setSupport(key, v)
    else el.value = String(resin.supports[key])
  }
  function save() {
    saveSupportProfile(name)
    name = ''
  }
</script>

{#snippet field(key: NumKey, label: string, unit: string, min: number, max: number, step: number, title = '')}
  <label class="field" {title}>
    <span>{label} <i>{unit}</i></span>
    <input type="number" {min} {max} {step} value={sup[key]} onchange={(e) => num(key, e, min, max)} />
  </label>
{/snippet}
{#snippet check(key: BoolKey, label: string, title: string)}
  <label class="check" {title}><input type="checkbox" checked={sup[key]} onchange={(e) => setSupport(key, e.currentTarget.checked)} />{label}</label>
{/snippet}

<section>
  <h3 class="hud-label row-head">Supports &amp; raft <button class="link" onclick={resetSupports}>Reset</button></h3>
  <label class="check">
    <input type="checkbox" checked={sup.enabled} onchange={(e) => setSupport('enabled', e.currentTarget.checked)} />
    Add supports <span class="dim">(leave off for pre-supported models)</span>
  </label>
  {#if sup.enabled}
    <div class="presets" role="radiogroup" aria-label="Support strength">
      {#each Object.entries(SUPPORT_PRESETS) as [id, p]}
        <button class="unit" class:on={preset === id} role="radio" aria-checked={preset === id} onclick={() => applySupportPreset(id as SupportPreset)}>{p.label}</button>
      {/each}
    </div>
    <div class="row">
      <select aria-label="Support set-up" value={resin.supportProfile} onchange={(e) => applySupportProfile(e.currentTarget.value)}>
        <option value="">{Object.keys(resin.supportProfiles).length ? 'Saved set-ups…' : 'No saved set-ups'}</option>
        {#each Object.keys(resin.supportProfiles).sort() as n}<option value={n}>{n}</option>{/each}
      </select>
      {#if resin.supportProfile}
        <button class="ghost mini-btn" title="Save these settings over {resin.supportProfile}" onclick={() => saveSupportProfile(resin.supportProfile)}>Update</button>
        <button class="ghost mini-btn" aria-label="Delete set-up" title="Delete {resin.supportProfile}" onclick={() => deleteSupportProfile(resin.supportProfile)}><Icon name="trash" size={12} /></button>
      {/if}
    </div>
    <div class="row">
      <input type="text" maxlength="60" placeholder="Save this set-up as…" bind:value={name} onkeydown={(e) => e.key === 'Enter' && save()} />
      <button class="ghost mini-btn" disabled={!name.trim()} onclick={save}>Save</button>
    </div>
    <div class="grid2">
      <label class="field" title="Organic: a smooth web of rounded cells, or flowing posts woven into each other. Pins stand alone. Trees share trunks: fewer feet, less resin, less to clean up.">
        <span>Style</span>
        <select value={sup.style} onchange={(e) => setSupport('style', e.currentTarget.value as SupportSettings['style'])}>
          <option value="pins">Pins</option>
          <option value="tree">Trees</option>
          <option value="organic">Organic lattice</option>
        </select>
      </label>
      {#if sup.style === 'organic'}
        <label class="field" title="Voronoi web: an open foam of rounded cells that shares the load. Woven posts: a post under each tip, with strands flowing between them.">
          <span>Pattern</span>
          <select value={sup.pattern ?? 'web'} onchange={(e) => setSupport('pattern', e.currentTarget.value as OrganicPattern)}>
            {#each Object.entries(PATTERNS) as [id, label]}<option value={id}>{label}</option>{/each}
          </select>
        </label>
      {/if}
      {#if sup.style === 'organic' && sup.pattern !== 'woven'}
        <label class="field" title="Least resin: only what carries the print. Balanced: closes cells between carrying strands for stiffness. Full: the whole foam.">
          <span>Web</span>
          <select value={sup.webFill ?? 'balanced'} onchange={(e) => setSupport('webFill', e.currentTarget.value as WebFill)}>
            {#each Object.entries(FILLS) as [id, label]}<option value={id}>{label}</option>{/each}
          </select>
        </label>
        {@render field('webCell', 'Cell size', 'mm', 2.5, 15, 0.5, 'Width of the cells. Smaller is stiffer and uses more resin. Very large models get wider cells.')}
        {@render field('webStrand', 'Strand', 'mm', 0.4, 3, 0.1, 'Thickness of a strand in its middle. Strands that carry more get thicker by themselves.')}
        {@render field('webBlend', 'Rounding', '0 to 1', 0, 1, 0.1, 'How softly strands melt together where they meet')}
      {/if}
      {#if sup.style === 'organic' && sup.pattern === 'woven'}
        <label class="field" title="How closely neighbouring posts are woven together">
          <span>Weave</span>
          <select value={sup.weave} onchange={(e) => setSupport('weave', e.currentTarget.value as Weave)}>
            {#each Object.entries(WEAVES) as [id, label]}<option value={id}>{label}</option>{/each}
          </select>
        </label>
      {/if}
      {@render field('spacing', 'Spacing', 'mm', 1, 10, 0.5, 'Distance between supports under flat areas. Closer holds better.')}
      {@render field('tip', 'Tip size', 'mm', 0.1, 1.5, 0.05, 'Width where the support touches the model. Smaller leaves smaller marks.')}
      {@render field('angle', 'Support below', '°', 10, 80, 5, 'Surfaces flatter than this get supports')}
      {@render field('lift', 'Lift off plate', 'mm, 0 = flat', 0, 30, 0.5, 'How far the model is raised. 0 prints it straight on the plate, with supports only under overhangs.')}
      {@render field('shaft', 'Post', 'mm, 0 = auto', 0, 3, 0.1, '0 sizes each post by its height')}
    </div>
    <details class="more">
      <summary>Tips, posts and placement</summary>
      <div class="grid2">
        <label class="field" title="A ball tip breaks off more cleanly; a cone is the usual shape">
          <span>Tip shape</span>
          <select value={sup.tipShape} onchange={(e) => setSupport('tipShape', e.currentTarget.value as 'cone' | 'ball')}>
            <option value="cone">Cone</option>
            <option value="ball">Ball</option>
          </select>
        </label>
        {@render field('depth', 'Tip depth', 'mm', 0, 1, 0.05, 'How far the tip reaches into the model. Deeper holds harder and marks more.')}
        {@render field('tipLength', 'Tip length', 'mm', 0.5, 8, 0.1)}
        {@render field('foot', 'Foot', 'mm, 0 = auto', 0, 12, 0.5, 'Width of the foot on the raft')}
      </div>
      {@render check('follow', 'Tips square to the surface', 'Tips meet slopes head on, for cleaner marks and a better hold')}
      {@render check('avoid', 'Lean around the model', 'Posts lean out to reach the plate instead of standing on the model')}
      {@render check('onModel', 'Allow standing on the model', 'Where the plate can’t be reached. Off leaves those spots without a support.')}
      {@render check('edges', 'Support lower edges', 'A row of supports along sharp edges that start in mid-air')}
      {@render check('anchors', 'Heavier at the bottom', 'Thicker supports under the lowest 2 mm, which take the first hard pulls')}
      {#if sup.style === 'organic' && sup.pattern !== 'woven'}{@render check('webFewer', 'Fewer contact points', 'A quarter more room between contact points. Lowest points, edges and islands are still supported. Turn off for heavy or flat parts.')}{/if}
      {#if sup.style !== 'organic'}{@render check('brace', 'Cross-brace tall supports', 'Zigzag bars between tall neighbours stop them swaying')}{/if}
      {@render check('autoIslands', 'Clear islands automatically', 'Looks for spots that start in mid-air and adds a support under each, until none are left')}
    </details>
    <h4 class="sub-head">Raft</h4>
    {#if sup.lift <= 0}
      <p class="hint small">Flat on the plate: each support stands on its own foot.</p>
    {:else}
      <label class="field">
        <span>Type</span>
        <select value={sup.raftType} onchange={(e) => setSupport('raftType', e.currentTarget.value as RaftType)}>
          {#each Object.entries(RAFT_TYPES) as [id, r]}<option value={id}>{r.label}</option>{/each}
        </select>
      </label>
      <p class="hint small">{RAFT_TYPES[sup.raftType].what}</p>
      <div class="grid2">
        {@render field('raft', 'Thickness', 'mm', 0.3, 3, 0.1)}
        {#if sup.raftType !== 'pads' && sup.raftType !== 'beams'}{@render field('raftMargin', 'Margin', 'mm', 0.5, 15, 0.5, 'How far it reaches past the outermost supports')}{/if}
        {#if sup.raftType === 'solid' || sup.raftType === 'holes'}{@render field('raftSlope', 'Edge slope', '°', 0, 60, 5, 'Slopes the rim so a scraper gets under it; 0 is straight')}{/if}
        {#if lattice}{@render field('raftBar', 'Bar width', 'mm', 0.4, 5, 0.1)}{/if}
        {#if lattice && sup.raftType !== 'beams'}{@render field('raftCell', 'Cell size', 'mm', 1.5, 25, 0.5, 'Distance between bars (or holes)')}{/if}
      </div>
    {/if}
    {#if resin.islandSupports}
      <p class="hint small">{resin.islandSupports} extra support{resin.islandSupports === 1 ? '' : 's'} under islands. <button class="link" onclick={clearIslandSupports}>Remove</button></p>
    {/if}
  {/if}
  <h4 class="sub-head">By hand</h4>
  {#if resin.result?.support && !placed.only}
    <button class="ghost wide" onclick={editSupports} title="Take over the {resin.result.support.count} supports of this slice and change them one by one">Edit these {resin.result.support.count} supports</button>
  {/if}
  <div class="row tools">
    <button class="ghost mini-btn" class:on={picking('support')} disabled={!activeModel()} onclick={() => toggle('support')} title="Click to add, drag to move, click a ring to remove">{picking('support') ? 'Done' : placed.only ? 'Add / move' : 'Place'}</button>
    <button class="ghost mini-btn" class:on={picking('paint')} disabled={!activeModel()} onclick={() => toggle('paint')} title="Paint an area: supports go under it at the set spacing">{picking('paint') ? 'Done' : 'Paint'}</button>
    <button class="ghost mini-btn" class:on={picking('rub')} disabled={!placed.support} onclick={() => toggle('rub')} title="Rub out supports">{picking('rub') ? 'Done' : 'Rub out'}</button>
    <button class="ghost mini-btn" class:on={picking('block')} disabled={!activeModel()} onclick={() => toggle('block')} title="Mark details automatic supports must stay off">{picking('block') ? 'Done' : 'Keep off'}</button>
    <button class="ghost mini-btn" disabled={!pick.undo} aria-label="Undo" title="Undo" onclick={undoPick}><Icon name="undo" size={12} /></button>
  </div>
  {#if picking('support') || picking('paint')}
    <label class="field">
      <span>Size of new supports</span>
      <select value={String(pick.size)} onchange={(e) => (pick.size = Number(e.currentTarget.value))}>
        <option value="0.6">Fine (60%)</option>
        <option value="1">Normal</option>
        <option value="1.5">Strong (150%)</option>
        <option value="2.2">Anchor (220%)</option>
      </select>
    </label>
  {/if}
  {#if placed.only}
    <p class="hint small">{placed.support} supports, edited by hand. <button class="link" onclick={automaticSupports}>Back to automatic</button></p>
  {:else if placed.support}
    <p class="hint small">{placed.support} placed by hand <button class="link" onclick={() => clearPicks('support')}>Clear</button></p>
  {/if}
  {#if placed.block}<p class="hint small">{placed.block} spots kept clear <button class="link" onclick={() => clearPicks('block')}>Clear</button></p>{/if}
  {#if picking('support')}<p class="hint small">Click the model to add a support, drag a ring to move it, click a ring to take it away. Amber rings are stronger, blue ones finer.</p>{/if}
  {#if picking('paint')}<p class="hint small">Drag over an overhang: supports go under it, {Math.max(0.6, sup.spacing)} mm apart.</p>{/if}
  {#if picking('rub') || picking('paint')}
    <label class="field"><span>Brush radius <i>mm</i></span><input type="number" min="0.5" max="20" step="0.5" value={pick.blockR} onchange={(e) => { const v = Number(e.currentTarget.value); if (v >= 0.5 && v <= 20) pick.blockR = v }} /></label>
  {/if}
  {#if picking('block')}
    <p class="hint small">Click faces and details that must stay free of automatic supports. Supports you place yourself, and ones that clear an island, still go there.</p>
    <label class="field"><span>Keep clear around it <i>mm</i></span><input type="number" min="0.5" max="20" step="0.5" value={pick.blockR} onchange={(e) => { const v = Number(e.currentTarget.value); if (v >= 0.5 && v <= 20) pick.blockR = v }} /></label>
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
  .row-head {
    display: flex;
    align-items: center;
  }
  .row-head .link {
    margin-left: auto;
  }
  .sub-head {
    margin: 12px 0 6px;
    font-size: 11px;
    font-weight: 600;
    color: var(--muted);
    text-transform: uppercase;
    letter-spacing: 0.08em;
  }
  .hint {
    margin: 4px 0 8px;
    font-size: 11px;
    line-height: 1.4;
    color: var(--faint);
  }
  .dim {
    color: var(--faint);
  }
  .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    font: inherit;
    font-size: 11px;
    cursor: pointer;
  }
  .row {
    display: flex;
    gap: 6px;
    margin-bottom: 8px;
  }
  .mini-btn {
    height: 28px;
    padding: 0 8px;
    font-size: 11px;
    white-space: nowrap;
  }
  .tools {
    flex-wrap: wrap;
  }
  .wide {
    width: 100%;
    margin-bottom: 8px;
  }
  .mini-btn.on {
    border-color: var(--accent);
    color: var(--accent);
  }
  .presets {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin: 6px 0 10px;
  }
  .unit {
    flex: 1 1 auto;
    height: 28px;
    padding: 0 9px;
    border-radius: 14px;
    border: 1px solid var(--border-strong);
    background: var(--bg);
    color: var(--text);
    font: inherit;
    font-size: 11px;
    cursor: pointer;
    white-space: nowrap;
  }
  .unit.on {
    border-color: var(--accent);
    color: var(--accent);
    background: color-mix(in srgb, var(--accent) 14%, var(--bg));
  }
  .check {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 4px 0;
    font-size: 12px;
    color: var(--muted);
    cursor: pointer;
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
  }
  select,
  input[type='text'],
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
  .more {
    margin: 2px 0 6px;
    font-size: 12px;
    color: var(--muted);
  }
  .more summary {
    cursor: pointer;
    padding: 4px 0;
  }
</style>
