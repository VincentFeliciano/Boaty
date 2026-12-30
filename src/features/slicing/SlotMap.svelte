<script lang="ts">
  // Which of the printer's filament slots feeds each colour of the print.
  import { loadSlots, setMatch, sl } from './store.svelte'
  import { baseMaterial } from '../../../electron/slicing/multicolor'

  let { printerId }: { printerId: string } = $props()
  const tools = $derived((sl.result?.summary?.filaments ?? []).map((f, i) => ({ ...f, id: i })).filter((f) => f.grams === null || f.grams > 0))
  $effect(() => {
    if (tools.length && printerId) void loadSlots(printerId)
  })
  const slotOf = (tool: number) => sl.slotMap.match.find((m) => m.tool === tool)?.slot ?? null
  const wrong = $derived(tools.filter((t) => { const s = sl.slotMap.slots.find((x) => x.id === slotOf(t.id)); return s && baseMaterial(s.material) !== baseMaterial(t.material) }))
</script>

{#if sl.slotMap.slots.length}
  <div class="map">
    <span class="cap">Colours in the print → slots in the printer</span>
    {#each tools as t (t.id)}
      <label>
        <i style:background={t.color}></i><span>{t.material}</span>
        <select aria-label="Slot for filament {t.id + 1}" value={String(slotOf(t.id) ?? '')} onchange={(e) => setMatch(t.id, e.currentTarget.value ? Number(e.currentTarget.value) : null)}>
          <option value="">Choose a slot</option>
          {#each sl.slotMap.slots as s}<option value={String(s.id)} disabled={s.loaded === false}>Slot {s.id}: {s.loaded === false ? 'empty' : `${s.material} ${s.color}`}</option>{/each}
        </select>
        <i style:background={sl.slotMap.slots.find((s) => s.id === slotOf(t.id))?.color ?? 'transparent'}></i>
      </label>
    {/each}
    {#each wrong as t}<p>Filament {t.id + 1} was sliced for {t.material}, but that slot holds another material. The temperatures would be wrong.</p>{/each}
  </div>
{:else if sl.slotMap.note}<p class="note">{sl.slotMap.note}</p>{/if}

<style>
  .map { display: flex; flex-direction: column; gap: 6px; margin: 8px 0; font-size: 12px; }
  .cap, .note { color: var(--muted); font-size: 12px; }
  label { display: grid; grid-template-columns: 16px 48px 1fr 16px; align-items: center; gap: 8px; }
  i { width: 16px; height: 16px; border: 1px solid var(--border-strong); border-radius: 4px; }
  select { min-width: 0; height: 30px; padding: 0 8px; border: 1px solid var(--border-strong); border-radius: 6px; background: var(--bg); color: var(--text); font: inherit; }
  p { margin: 0; color: var(--text); line-height: 1.4; }
</style>
