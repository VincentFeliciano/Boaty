<script lang="ts">
  import Icon from '../../components/Icon.svelte'
  import type { CalibrationKind } from '../../engine/geometry/calibration'
  import { ws } from '../workspace/store.svelte'
  import { applyCalibration, calib, openCalibration } from './calibrate.svelte'

  const KINDS: { id: CalibrationKind; label: string; what: string; unit: string; from: number; to: number; step: number; min: number; max: number; inc: number }[] = [
    { id: 'temperature', label: 'Temperature tower', what: 'Finds the nozzle temperature with the cleanest overhangs and least stringing.', unit: '°C', from: 220, to: 190, step: 5, min: 150, max: 320, inc: 5 },
    { id: 'flow', label: 'Flow squares', what: 'Finds the flow ratio that gives smooth, gap-free top surfaces.', unit: '×', from: 0.9, to: 1.1, step: 0.05, min: 0.7, max: 1.3, inc: 0.01 },
    { id: 'retraction', label: 'Retraction test', what: 'Finds the shortest retraction that stops strings. Bowden printers (like the Mega X) usually need 2–6 mm; direct drive 0.4–2 mm.', unit: 'mm', from: 1, to: 6, step: 1, min: 0, max: 12, inc: 0.2 },
    { id: 'pressure-advance', label: 'Pressure advance tower', what: 'Finds the pressure advance (linear advance) that keeps corners sharp. Needs firmware with linear advance (Marlin M900) or Klipper.', unit: '', from: 0, to: 0.1, step: 0.01, min: 0, max: 2, inc: 0.005 },
  ]
  let pick = $state<CalibrationKind>('temperature')
  const k = $derived(KINDS.find((x) => x.id === pick)!)
  let p = $state({ from: 220, to: 190, step: 5 })
  function choose(id: CalibrationKind) {
    pick = id
    const d = KINDS.find((x) => x.id === id)!
    p = { from: d.from, to: d.to, step: d.step }
  }
  const count = $derived(Math.min(40, Math.floor(Math.abs(p.to - p.from) / Math.max(1e-6, Math.abs(p.step)) + 1e-6) + 1))
  const cur = $derived(calib.current && calib.current.modelId === ws.activeId ? calib.current : null)
</script>

<section>
  <details class="more" open={!!cur}>
    <summary><Icon name="target" size={12} /> Calibration prints</summary>
    {#if cur}
      <div class="current">
        <b>{cur.cal.name}</b>
        <p class="hint">{cur.cal.howTo} After printing, pick the best one to use it from now on:</p>
        {#each cur.cal.steps as s}
          <button class="step" class:on={calib.applied === String(s.value)} onclick={() => applyCalibration(s.value)}>{s.label}</button>
        {/each}
        {#if calib.applied}<p class="ok">Saved: {calib.applied} is now in your slice settings (Adjust / All slicer settings).</p>{/if}
      </div>
    {/if}
    <div class="kinds">
      {#each KINDS as x}
        <button class="kind" class:on={pick === x.id} onclick={() => choose(x.id)}>{x.label}</button>
      {/each}
    </div>
    <p class="hint">{k.what}</p>
    <div class="grid3">
      <label class="field"><span>From {k.unit}</span><input type="number" min={k.min} max={k.max} step={k.inc} bind:value={p.from} /></label>
      <label class="field"><span>To {k.unit}</span><input type="number" min={k.min} max={k.max} step={k.inc} bind:value={p.to} /></label>
      <label class="field"><span>Step</span><input type="number" min={k.inc} max={k.max} step={k.inc} bind:value={p.step} /></label>
    </div>
    <button class="ghost wide" disabled={!(p.step > 0) || count > 20} onclick={() => openCalibration(pick, $state.snapshot(p))}>
      <Icon name="plus" size={13} />Make it ({count} {pick === 'flow' ? 'squares' : 'bands'})
    </button>
    {#if count > 20}<p class="hint">That’s more than 20 steps: use a bigger step.</p>{/if}
    <p class="hint">It opens as a new tab with everything set up. Slice it with your usual printer and filament, then print.</p>
  </details>
</section>

<style>
  section {
    padding: 12px 0;
    border-bottom: 1px solid var(--border);
  }
  .more summary {
    cursor: pointer;
    padding: 4px 0;
    font-size: 12px;
    color: var(--muted);
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .kinds {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin: 6px 0;
  }
  .kind,
  .step {
    border: 1px solid var(--border-strong);
    background: transparent;
    color: var(--text);
    border-radius: 6px;
    font: inherit;
    font-size: 11px;
    padding: 4px 8px;
    cursor: pointer;
  }
  .step {
    display: block;
    width: 100%;
    text-align: left;
    margin: 3px 0;
  }
  .kind.on,
  .step.on,
  .kind:hover,
  .step:hover {
    border-color: var(--neon-line);
    color: var(--accent);
  }
  .hint {
    margin: 6px 0;
    font-size: 11px;
    line-height: 1.4;
    color: var(--faint);
  }
  .ok {
    font-size: 11px;
    color: var(--ok);
  }
  .grid3 {
    display: grid;
    grid-template-columns: 1fr 1fr 1fr;
    gap: 0 6px;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-bottom: 8px;
    font-size: 11px;
    color: var(--muted);
  }
  input[type='number'] {
    width: 100%;
    height: 28px;
    padding: 0 6px;
    border-radius: 6px;
    background: var(--bg);
    border: 1px solid var(--border-strong);
    color: var(--text);
    font: inherit;
    font-size: 12px;
    box-sizing: border-box;
  }
  .wide {
    width: 100%;
    justify-content: center;
    height: 30px;
    font-size: 12px;
  }
  .current {
    padding: 8px;
    margin: 6px 0;
    border: 1px solid var(--neon-soft);
    border-radius: 8px;
    font-size: 12px;
  }
</style>
