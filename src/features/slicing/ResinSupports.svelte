<script lang="ts">
  // Resin supports and rafts: presets, saved set-ups, and every setting behind them.
  import ResinCard from './ResinCard.svelte'
  import Icon from '../../components/Icon.svelte'
  import { PATTERNS, WEAVES, type OrganicPattern, type Weave } from '../../engine/resin/organic'
  import { FILLS, type WebFill } from '../../engine/resin/web'
  import { RAFT_TYPES, type RaftType } from '../../engine/resin/rafts'
  import { densityOf, spacingFor, SUPPORT_PRESETS, type SupportPreset, type SupportSettings } from '../../engine/resin/supports'
  import { activeModel, reopenSaved, ws } from '../workspace/store.svelte'
  import { addSupports, removeSupports, toggleSupportView, applySupportPreset, applySupportProfile, clearIslandSupports, deleteSupportProfile, resetSupports, resin, saveSupportedStl, saveSupportProfile, setDensity, setSupport, supportPresetOf } from './resin.svelte'
  import { automaticSupports, clearPicks, editSupports, pick, startPick, stopPick, undoPick, type PickKind } from './resinPick.svelte'

  const sup = $derived(resin.supports)
  const preset = $derived(supportPresetOf(sup))
  /** Density on the slider while it is dragged, before it is set. */
  let dragging = $state<number | null>(null)
  const density = $derived(dragging ?? densityOf(sup.spacing))
  const lattice = $derived(['waffle', 'cross', 'honeycomb', 'beams', 'holes', 'slime'].includes(sup.raftType))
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
  /** The supports on show: just added, or in the sliced file. */
  const now = $derived(resin.built ?? resin.result?.support ?? null)
  const busy = $derived(resin.building || resin.slicing || resin.orient.busy || !!resin.auto)
  const any = $derived(sup.enabled || placed.support > 0 || placed.only || resin.islandSupports > 0)
  const done = $derived(!!now && !resin.outdated && (sup.enabled || placed.only))
  const spent = $derived(sup.lift <= 0 ? 'flat on the plate' : RAFT_TYPES[sup.raftType].label)
  const STYLES = { pins: 'Pins', tree: 'Trees', organic: 'Organic lattice' }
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

<ResinCard title="Supports" note={now ? `${now.count} added` : any ? 'on' : 'off'}>
  <button class="add" disabled={!activeModel() || busy || done} onclick={() => addSupports(placed.only)} title="Adds supports wherever the model needs them, and shows them in 3D">
    {#if resin.building}<span class="spinner"></span>Adding supports {Math.round(resin.progress * 100)}%{:else}<Icon name={done ? 'check' : 'plus'} size={15} />{done ? 'Supports added' : resin.outdated && (sup.enabled || placed.only) ? 'Update supports' : 'Add supports'}{/if}
  </button>
  {#if now && any}
    {#if resin.outdated}<p class="state weak">These were made before your last change. Update to see the new ones, or just slice: they are made again then.</p>{/if}
    <p class="state"><b>{now.count}</b> supports{now.onModel ? ` · ${now.onModel} standing on the model` : ''}{now.fixes ? ` · ${now.fixes} under islands` : ''}{now.missed ? ` · ${now.missed} spots had no room` : ''}</p>
    {#if now.cut}<p class="state" title="After placing them, Boaty checks that nothing but the tip of each support touches the model. Ones that ran into it were led around it; these had no way around, so they were taken out.">{now.cut} support{now.cut === 1 ? '' : 's'} left out: {now.cut === 1 ? 'it' : 'they'} would have cut through the model.</p>{/if}
    {#if now.kept}<p class="state" title="Narrow holes, slots and gaps, like hinge pins, sockets and the clearance between moving parts: supports cured in there can't be taken out. Small hole ceilings print fine without them.">{now.kept} spot{now.kept === 1 ? '' : 's'} inside holes or gaps left free, so no support gets trapped there.</p>{/if}
    {#if now.ledges || now.longRuns}<p class="state" title="Ledges narrower than about 1 mm that hang off the model cure fine on their own, so they get no supports to mark them. Overhangs a little steeper than the angle limit get supports anyway when they run out far, since they sag as they grow.">{now.ledges ? `${now.ledges} tiny ledge${now.ledges === 1 ? '' : 's'} left to print on their own` : ''}{now.ledges && now.longRuns ? ' · ' : ''}{now.longRuns ? `${now.longRuns} long overhang${now.longRuns === 1 ? '' : 's'} near the limit held anyway` : ''}.</p>{/if}
    {#if now.narrow}<p class="state weak" title="Supports only under a small part of a much wider model: each layer pulls off-centre on them. Tilting it puts the long overhangs where supports can hold them.">Wide model on a small base: tilt it so the overhangs get supports.</p>{/if}
    {#if now.starter}<p class="state" title="The model starts on an edge or a point, so a small pip under it starts the first layers flat. The first support holds the pip.">Starter bump under the lowest point: sand it off after printing.</p>{/if}
    {#if now.load > 0}<p class="state" class:weak={now.load > 1 / 1.5} title="Worked out from the hardest pull of any layer leaving the film, and the weight hanging from the plate. An estimate: resins and films differ.">{now.load > 1 / 1.5 ? 'May be too weak' : 'Strong enough'}: the hardest-pulled tip holds <b>{(1 / now.load).toFixed(1)}×</b> the pull expected{now.load > 1 / 1.5 ? '. Tilt the model, hollow it, or pick a heavier thickness or more density' : ''}.</p>{/if}
    <label class="check"><input type="checkbox" checked={resin.showSupports} onchange={(e) => toggleSupportView(e.currentTarget.checked)} />Show in 3D</label>
    {#if resin.showSupports}<p class="hint">Drag the view over the top to turn the print upside down and see it hanging from the platform.</p>{/if}
    <div class="help-btn" data-help="Save supported STL" title="Saves the model raised on these supports and raft as one STL, ready to open in any slicer. The model here is left as it is.">
    <button class="ghost wide" disabled={busy || resin.exportingStl || resin.outdated} onclick={saveSupportedStl}>
      {#if resin.exportingStl}<span class="spinner"></span>Saving…{:else}<Icon name="download" size={12} />Save pre-supported STL{/if}
    </button>
    </div>
    {#if resin.stlSaved}
      <p class="hint small">Saved {resin.stlSaved.path.split(/[\\/]/).pop()}{resin.stlSaved.verified ? '' : ', but the read-back check did not match'}. <button class="link" onclick={() => reopenSaved(resin.stlSaved!.path)}>Open it</button></p>
    {:else if resin.stlError}
      <p class="state weak">{resin.stlError}</p>
    {:else if resin.hollow.enabled}
      <p class="hint small">The STL is solid: hollowing and drain holes are added when slicing.</p>
    {/if}
  {:else if sup.enabled}
    <p class="hint">Supports are on. Add them now to see them first, or just slice: they are included.</p>
  {:else if placed.support}
    <p class="hint">Only the {placed.support} placed by hand will be used. <button class="link" onclick={() => addSupports(true)}>Show them</button></p>
  {:else}
    <p class="hint">None now: the model is sliced as it is, which is right for models with supports already on them.</p>
  {/if}
    {#if resin.islandSupports}
      <p class="hint small">{resin.islandSupports} extra support{resin.islandSupports === 1 ? '' : 's'} under islands. <button class="link" onclick={clearIslandSupports}>Remove</button></p>
    {/if}
  {#if any}
    <button class="ghost wide" disabled={busy} onclick={removeSupports}><Icon name="trash" size={12} />Remove all supports</button>
  {/if}
  <div class="pick" data-help="Thickness">
    <span class="cap">Thickness <i>how big each support is</i></span>
    <div class="presets" role="radiogroup" aria-label="Support thickness">
      {#each Object.entries(SUPPORT_PRESETS) as [id, p]}
        <button class="unit" class:on={preset.exact && preset.id === id} class:near={!preset.exact && preset.id === id} role="radio" aria-checked={preset.exact && preset.id === id} onclick={() => applySupportPreset(id as SupportPreset)}>{p.label}</button>
      {/each}
    </div>
    {#if !preset.exact}<p class="hint small">Sizes set by hand: closest to {SUPPORT_PRESETS[preset.id].label}.</p>{/if}
  </div>
  <label class="field density">
    <span>Density <i>how many supports, 1 to 10</i></span>
    <span class="dens">
      <input type="range" min="1" max="10" step="1" value={density} aria-valuetext="{density} of 10, {spacingFor(density)} mm apart" oninput={(e) => (dragging = Number(e.currentTarget.value))} onchange={(e) => { dragging = null; setDensity(Number(e.currentTarget.value)) }} />
      <b class="mono">{density}</b>
    </span>
  </label>
  <p class="hint small dens-note">{spacingFor(density)} mm apart{dragging !== null && now && !resin.outdated && dragging !== densityOf(sup.spacing) ? ` · about ${Math.round(now.count * (sup.spacing / spacingFor(dragging)) ** 2)} supports (now ${now.count})` : density <= 2 ? ' · few supports, for sturdy flat-bottomed parts' : density >= 8 ? ' · packed close, for heavy or delicate prints' : ''}</p>
</ResinCard>

<ResinCard title="Add or edit by hand" note={placed.support ? `${placed.support} placed` : ''} fold="hand" open>
  {#if now && !placed.only}
    <button class="ghost wide" onclick={editSupports} title="Take over the supports on show and change them one by one">Edit these {now.count} one by one</button>
  {/if}
  <div class="row tools">
    <button class="ghost mini-btn" class:on={picking('support')} disabled={!activeModel()} onclick={() => toggle('support')} title="Click to add, drag to move. Use Rub out to remove one">{picking('support') ? 'Done' : placed.only ? 'Add / move' : 'Add one'}</button>
    <button class="ghost mini-btn" class:on={picking('paint')} disabled={!activeModel()} onclick={() => toggle('paint')} title="Paint an area: supports go under it at the set spacing">{picking('paint') ? 'Done' : 'Paint area'}</button>
    <button class="ghost mini-btn" class:on={picking('rub')} disabled={!placed.support} onclick={() => toggle('rub')} title="Rub out supports">{picking('rub') ? 'Done' : 'Rub out'}</button>
    <button class="ghost mini-btn" class:on={picking('block')} disabled={!activeModel()} onclick={() => toggle('block')} title="Mark details automatic supports must stay off">{picking('block') ? 'Done' : 'Keep off'}</button>
    {#if pick.undo}<button class="ghost mini-btn undo" onclick={undoPick}><Icon name="undo" size={12} />Undo</button>{/if}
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
</ResinCard>

<h4 class="group">Settings <button class="link" onclick={resetSupports}>Reset all</button></h4>

<ResinCard title="Style" note={STYLES[sup.style]} fold="style" open>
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
        <label class="field" title="Voronoi web: an open foam of rounded cells that shares the load. Slime web: the same foam made to look like slime, thick at the raft and thinning towards the model, with sagging braces and webbing in the corners. Woven posts: a post under each tip, with strands flowing between them.">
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
    </div>
</ResinCard>

<ResinCard title="Size and spacing" note="{sup.tip} mm tips, {sup.spacing} mm apart" fold="size">
    <div class="grid2">
      {@render field('spacing', 'Spacing', 'mm', 1, 10, 0.5, 'Distance between supports under flat areas. Closer holds better.')}
      {@render field('tip', 'Tip size', 'mm', 0.1, 1.5, 0.05, 'Width where the support touches the model. Smaller leaves smaller marks.')}
      {@render field('angle', 'Support below', '°', 10, 80, 5, 'Surfaces flatter than this get supports')}
      {@render field('shaft', 'Post', 'mm, 0 = auto', 0, 3, 0.1, '0 sizes each post by its height')}
    </div>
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
</ResinCard>

<ResinCard title="Placement" fold="place" advanced>
      {@render check('follow', 'Tips square to the surface', 'Tips meet slopes head on, for cleaner marks and a better hold')}
      {@render check('avoid', 'Lean around the model', 'Posts lean out to reach the plate instead of standing on the model')}
      {@render check('onModel', 'Allow standing on the model', 'Where the plate can’t be reached. Off leaves those spots without a support.')}
      {@render check('clearHoles', 'Keep holes and gaps clear', 'No supports inside narrow holes, slots and gaps (hinge pins, sockets, clearances), where they cure in and can’t be taken out')}
      {@render check('starter', 'Starter bump', 'Where the model starts on an edge or a point, a small pip there starts the first layers flat. Sand it off after printing.')}
      {@render check('edges', 'Support lower edges', 'A row of supports along sharp edges that start in mid-air')}
      {@render check('anchors', 'Heavier at the bottom', 'Thicker supports under the lowest 2 mm, which take the first hard pulls')}
      {#if sup.style === 'organic' && sup.pattern !== 'woven'}{@render check('webFewer', 'Fewer contact points', 'A quarter more room between contact points. Lowest points, edges and islands are still supported. Turn off for heavy or flat parts.')}{/if}
      {#if sup.style !== 'organic'}{@render check('brace', 'Cross-brace tall supports', 'Zigzag bars between tall neighbours stop them swaying')}{/if}
      {@render check('autoIslands', 'Clear islands automatically', 'Looks for spots that start in mid-air and adds a support under each, until none are left')}
</ResinCard>

<ResinCard title="Raft and lift" note={sup.lift > 0 ? `${sup.lift} mm, ${spent}` : spent} fold="raft">
      {@render field('lift', 'Lift off plate', 'mm, 0 = flat', 0, 30, 0.5, 'How far the model is raised. 0 prints it straight on the plate, with supports only under overhangs.')}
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
</ResinCard>

<ResinCard title="Saved set-ups" note={resin.supportProfile} fold="setups" advanced>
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
</ResinCard>

<style>
  .add {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    width: 100%;
    height: 36px;
    margin-bottom: 8px;
    border: 1px solid var(--accent);
    border-radius: var(--r-md);
    background: rgba(var(--accent-rgb), 0.14);
    color: var(--accent);
    font: inherit;
    font-size: 13px;
    font-weight: 700;
    cursor: pointer;
  }
  .add:hover:not(:disabled) {
    background: rgba(var(--accent-rgb), 0.24);
    box-shadow: var(--glow-sm);
  }
  .add:disabled {
    opacity: 0.55;
    cursor: default;
  }
  .state {
    margin: 0 0 4px;
    font-size: 12px;
    line-height: 1.45;
    color: var(--muted);
  }
  .state.weak {
    color: #f0b429;
  }
  .state b {
    color: var(--text);
  }
  .cap {
    display: block;
    margin-top: 4px;
    font-size: 11px;
    color: var(--muted);
  }
  .group {
    display: flex;
    align-items: baseline;
    margin: 18px 2px 0;
    font-size: 11px;
    font-weight: 600;
    color: var(--muted);
    text-transform: uppercase;
    letter-spacing: 0.08em;
  }
  .group .link {
    margin-left: auto;
    text-transform: none;
    letter-spacing: 0;
  }
  .hint {
    margin: 4px 0 8px;
    font-size: 11px;
    line-height: 1.4;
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
    display: grid;
    grid-template-columns: 1fr 1fr;
  }
  .tools .undo {
    grid-column: 1 / -1;
  }
  .tools .mini-btn {
    justify-content: center;
  }
  .wide {
    width: 100%;
    justify-content: center;
    margin-bottom: 8px;
  }
  .mini-btn.on {
    border-color: var(--accent);
    color: var(--accent);
  }
  .cap i {
    font-style: normal;
    color: var(--faint);
  }
  .unit.near {
    border-style: dashed;
    border-color: var(--neon-line);
  }
  .dens {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .dens input {
    flex: 1;
    accent-color: var(--accent);
  }
  .dens b {
    min-width: 18px;
    text-align: right;
    color: var(--accent);
  }
  .dens-note {
    margin-top: -4px;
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
</style>
