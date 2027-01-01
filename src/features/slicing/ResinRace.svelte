<script lang="ts">
  // Which engine does the math, and how long each took on the current model.
  import { engines, JOBS, loadEngines, setEngine, type Job } from '../../app/engines.svelte'
  import { engineBusy } from './resin.svelte'
  import BloodSwitch from '../../app/BloodSwitch.svelte'

  const busy = $derived(engineBusy())
  const sec = (n: number) => `${n.toFixed(n < 10 ? 2 : 1)} s`
  /** The newest runs on the newest run's model: a row for each job, a column for each engine used. */
  const last = $derived.by(() => {
    const top = engines.timings[0]
    if (!top) return null
    const here = engines.timings.filter((t) => t.model === top.model)
    const cols = engines.list.filter((e) => here.some((t) => t.engine === e.id))
    const rows = (Object.keys(JOBS) as Job[]).filter((j) => here.some((t) => t.what === j))
    return { top, cols, rows: rows.map((what) => ({ what, runs: cols.map((e) => here.find((t) => t.what === what && t.engine === e.id)) })) }
  })
  const reused = $derived(!!last?.rows.some((r) => r.runs.some((t) => t?.took?.reused)))
</script>

<div class="race">
<BloodSwitch />
<details>
  <summary>Engines and times</summary>
  {#if engines.list.length > 2}
  <div class="pickrow" role="radiogroup" aria-label="Engine for scanning, repair, supports and slicing">
    {#each engines.list as e (e.id)}
      <button role="radio" aria-checked={engines.id === e.id} class:on={engines.id === e.id} disabled={busy || e.state !== 'ready'} title={e.why ?? ''} onclick={() => setEngine(e.id)}>
        {e.name}{#if e.state === 'checking' || e.state === 'waiting'}<small>checking…</small>{:else if e.state === 'refused'}<small>refused</small>{/if}
      </button>
    {/each}
  </div>
  {/if}
  {#each engines.list.filter((e) => e.why) as e}<p class="why">{e.name}: {e.why}</p>{/each}
  {#if last}
    <table>
      <thead><tr><td></td>{#each last.cols as e}<th>{e.name}</th>{/each}</tr></thead>
      <tbody>
        {#each last.rows as r}
          <tr><th>{JOBS[r.what]}</th>{#each r.runs as t}<td>{t ? sec(t.total) : '–'}{t?.took?.reused ? '*' : ''}</td>{/each}</tr>
        {/each}
      </tbody>
    </table>
    <p>{last.top.model}{reused ? '. * Used the supports already on show' : ''}</p>
  {:else}
    <p>Do the same job with the switch on and off to compare times.</p>
  {/if}
  <p>
    <button class="text" onclick={() => window.api.engines.openFolder()}>Engines folder</button> ·
    <button class="text" disabled={engines.checking || busy} onclick={loadEngines}>{engines.checking ? 'Checking…' : 'Look for new engines'}</button>
  </p>
  {#if engines.error}<p class="why">{engines.error}</p>{/if}
</details>
</div>

<style>
  .race { flex: none; padding: 8px 0; border-bottom: 1px solid var(--border); font-size: 12px; }
  summary { cursor: pointer; margin: 4px 0 6px; color: var(--muted); }
  .pickrow { display: grid; grid-template-columns: repeat(auto-fit, minmax(90px, 1fr)); gap: 6px; }
  .pickrow button { min-height: 30px; padding: 5px; border: 1px solid var(--border-strong); border-radius: 6px; background: none; color: inherit; font: inherit; cursor: pointer; overflow-wrap: anywhere; }
  .pickrow button.on { background: rgba(var(--accent-rgb), 0.15); border-color: var(--accent); }
  .pickrow button:disabled:not(.on) { opacity: 0.6; cursor: default; }
  small { display: block; font-size: 11px; opacity: 0.8; }
  table { width: 100%; margin-top: 8px; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  th { font-weight: 500; text-align: left; color: var(--muted); }
  thead th, tbody td { text-align: right; }
  p { margin: 6px 0 0; color: var(--muted); overflow-wrap: anywhere; }
  .why { color: var(--text); }
  .text { padding: 0; border: 0; background: none; color: var(--accent); font: inherit; cursor: pointer; }
</style>
