<script lang="ts">
  // The filaments a print can use: material and colour for each, and how the printer changes them.
  import { drawPaint } from '../workspace/paint.svelte'
  import Icon from '../../components/Icon.svelte'
  import { addSlot, colorsOf, madeForThis, removeSlot, setMulticolor, setSlot, setupOf, sl } from './store.svelte'

  let { presetVals }: { presetVals: Record<string, string> } = $props()
  const slots = $derived(colorsOf())
  const setup = $derived(setupOf(presetVals))
  const mc = $derived(sl.settings.multicolor ?? {})
  const several = $derived(slots.length > 1)
  /** The purge amount only counts where the engine purges into the tower itself. */
  const purges = $derived(presetVals.purge_in_prime_tower === '1' && presetVals.single_extruder_multi_material === '1')
  const fits = $derived((sl.catalog?.filaments ?? []).filter((f) => sl.showAll || madeForThis(f)))
  const HOW = $derived({
    heads: `This printer has ${setup.nozzles} print heads. Filament 1 is head 1, filament 2 is head 2, and so on, so nothing is flushed at a change.`,
    nozzles: `This printer has ${setup.nozzles} nozzles that share the filaments. Spreading colours over both nozzles wastes the least.`,
    unit: 'The printer’s filament unit swaps colours by itself. Filament 1 is slot 1, unless you match them up when sending.',
    hand: 'The print pauses at every colour change so you can swap the filament (M600). Best with a few changes, such as lettering on top.',
  }[setup.kind])
</script>

<div class="fils">
  <div class="head">
    <span>Filaments</span>
    <button class="ghost sm" disabled={slots.length >= setup.max} title={slots.length >= setup.max ? `This printer takes ${setup.max}` : 'Add another filament or colour'} onclick={addSlot}><Icon name="plus" size={12} />Add a colour</button>
  </div>
  {#each slots as s, i (i)}
    <div class="slot">
      <label class="dot" title="Colour of filament {i + 1}" style:background={s.color}><b>{i + 1}</b><input type="color" value={s.color.toLowerCase()} aria-label="Colour of filament {i + 1}" onchange={(e) => (setSlot(i, { color: e.currentTarget.value }), drawPaint())} /></label>
      <select aria-label="Filament {i + 1}" title={s.filament} value={s.filament} onchange={(e) => setSlot(i, { filament: e.currentTarget.value })}>
        {#each fits as p}<option value={p.name}>{p.name}</option>{/each}
        {#if !fits.some((p) => p.name === s.filament)}<option value={s.filament}>{s.filament}</option>{/if}
      </select>
      {#if several && setup.kind === 'nozzles' && mc.nozzles === 'manual'}
        <select class="noz" aria-label="Nozzle for filament {i + 1}" value={String(s.nozzle ?? 1)} onchange={(e) => setSlot(i, { nozzle: Number(e.currentTarget.value) })}>
          {#each Array(setup.nozzles) as _, n}<option value={String(n + 1)}>{setup.nozzles === 2 ? ['Left', 'Right'][n] : `Nozzle ${n + 1}`}</option>{/each}
        </select>
      {/if}
      {#if i > 0}<button class="icon-btn mini" title="Remove filament {i + 1}" aria-label="Remove filament {i + 1}" onclick={() => (removeSlot(i), drawPaint())}><Icon name="close" size={11} /></button>{/if}
    </div>
  {/each}
  {#if several}
    <p class="hint small">{HOW}</p>
    {#if slots.length > setup.max}<p class="warn">This printer takes {setup.max}. Filaments {setup.max + 1} and up can’t be used on it.</p>{/if}
    <div class="grid">
      {#if setup.canChoose}
        <label class="field" title="How the printer swaps filaments: by itself with a filament unit or several nozzles, or by hand, where it pauses for you at each change."><span>Colour changes</span>
          <select value={setup.kind} onchange={(e) => setMulticolor({ swap: e.currentTarget.value as 'unit' | 'hand' })}>
            <option value="unit">Automatic unit</option>
            <option value="hand">By hand</option>
          </select>
        </label>
      {/if}
      {#if setup.kind === 'nozzles'}
        <label class="field"><span>Nozzle for each</span>
          <select value={mc.nozzles ?? 'auto'} onchange={(e) => setMulticolor({ nozzles: e.currentTarget.value === 'manual' ? 'manual' : undefined })}>
            <option value="auto">Least waste</option>
            <option value="manual">I choose</option>
          </select>
        </label>
      {/if}
      <label class="field" title="A small tower beside the model where the old colour is cleared out, so it doesn't end up in the print">
        <span>Purge tower</span>
        <select value={mc.tower === false ? 'off' : 'on'} onchange={(e) => setMulticolor({ tower: e.currentTarget.value === 'off' ? false : undefined })}>
          <option value="on">On</option>
          <option value="off">Off</option>
        </select>
      </label>
      {#if purges && mc.tower !== false}
        <label class="field" title="How much plastic is cleared out at each change. More for dark to light, less to save filament.">
          <span>Purge <i>%</i></span>
          <input type="number" min="10" max="500" step="10" placeholder="100" value={mc.purge ?? ''} onchange={(e) => setMulticolor({ purge: e.currentTarget.value === '' ? undefined : Number(e.currentTarget.value) })} />
        </label>
      {/if}
    </div>
    <p class="hint small">Use them with the Paint tool (Colour), or pick a filament for a whole part under Parts.</p>
  {/if}
</div>

<style>
  .fils { display: flex; flex-direction: column; gap: 6px; margin: 4px 0 8px; }
  .head { display: flex; align-items: center; justify-content: space-between; font-size: 12px; color: var(--muted); }
  .slot { display: flex; align-items: center; gap: 6px; }
  .slot select { flex: 1; min-width: 0; }
  .slot .noz { flex: 0 0 74px; }
  .dot { position: relative; display: grid; place-items: center; flex: none; width: 28px; height: 28px; border: 1px solid var(--border-strong); border-radius: 6px; cursor: pointer; }
  .dot b { padding: 0 4px; border-radius: 4px; background: #000a; color: #fff; font-size: 11px; line-height: 15px; }
  .dot input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
  .dot:focus-within { outline: 2px solid var(--accent); outline-offset: 1px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .field { display: flex; flex-direction: column; gap: 4px; min-width: 0; font-size: 12px; color: var(--muted); }
  i { font-style: normal; color: var(--faint); }
  select, input[type='number'] { width: 100%; height: 30px; padding: 0 8px; border: 1px solid var(--border-strong); border-radius: 6px; background: var(--bg); color: var(--text); font: inherit; font-size: 12px; }
  .ghost { display: inline-flex; align-items: center; gap: 5px; padding: 4px 8px; font-size: 12px; }
  .hint { margin: 0; font-size: 12px; line-height: 1.45; color: var(--faint); }
  .warn { margin: 0; font-size: 12px; color: var(--text); }
</style>
