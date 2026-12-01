<script lang="ts">
  // Recipes and batch slicing for resin.
  import ResinCard from './ResinCard.svelte'
  import Icon from '../../components/Icon.svelte'
  import { ORIENT_GOALS, type OrientGoal } from '../../engine/resin/orient'
  import { activeModel } from '../workspace/store.svelte'
  import { resin } from './resin.svelte'
  import { addFiles, batch, clearBatch, deleteRecipe, pickRecipe, runBatch, runRecipe, saveRecipe, stopBatch } from './resinRecipes.svelte'

  let name = $state('')
  let input = $state<HTMLInputElement>()
  const busy = $derived(batch.running || resin.slicing || resin.building || resin.orient.busy || !!resin.auto)
  const left = $derived(batch.items.filter((i) => i.state === 'waiting' || i.state === 'failed').length)
  function save() {
    saveRecipe(name)
    name = ''
  }
</script>

<ResinCard title="Many files at once" note="recipes and batch" fold="batch">
    <p class="hint">A recipe is a saved way of getting models ready. Run it on this model, or on many files at once.</p>
    <div class="row">
      <select aria-label="Recipe" value={batch.name} disabled={busy} onchange={(e) => pickRecipe(e.currentTarget.value)}>
        <option value="">{Object.keys(batch.recipes).length ? 'Choose a recipe…' : 'No saved recipes'}</option>
        {#each Object.keys(batch.recipes).sort() as n}<option value={n}>{n}</option>{/each}
      </select>
      {#if batch.name}
        <button class="ghost mini" onclick={() => saveRecipe(batch.name)}>Update</button>
        <button class="ghost mini" aria-label="Delete recipe" title="Delete {batch.name}" onclick={() => deleteRecipe(batch.name)}><Icon name="trash" size={12} /></button>
      {/if}
    </div>
    <label class="check"><input type="checkbox" bind:checked={batch.recipe.orient} />Auto-orient</label>
    {#if batch.recipe.orient}
      <select class="in" aria-label="Orient for" value={batch.recipe.goal} onchange={(e) => (batch.recipe.goal = e.currentTarget.value as OrientGoal)}>
        {#each Object.entries(ORIENT_GOALS) as [id, g]}<option value={id}>{g.label}</option>{/each}
      </select>
    {/if}
    <label class="check"><input type="checkbox" bind:checked={batch.recipe.supports} />Add supports</label>
    {#if batch.recipe.supports}
      <select class="in" aria-label="Support set-up" bind:value={batch.recipe.supportProfile}>
        <option value="">Current support settings</option>
        {#each Object.keys(resin.supportProfiles).sort() as n}<option value={n}>{n}</option>{/each}
      </select>
    {/if}
    <label class="check"><input type="checkbox" bind:checked={batch.recipe.hollow} />Hollow (current hollowing settings)</label>
    <select class="in" aria-label="Resin" bind:value={batch.recipe.resin}>
      <option value="">Current exposure</option>
      {#each Object.keys(resin.profiles).sort() as n}<option value={n}>{n}</option>{/each}
    </select>
    <div class="row">
      <input type="text" maxlength="60" placeholder="Save this recipe as…" bind:value={name} onkeydown={(e) => e.key === 'Enter' && save()} />
      <button class="ghost mini" disabled={!name.trim()} onclick={save}>Save</button>
    </div>
    <button class="ghost wide" disabled={!activeModel() || busy} onclick={runRecipe} title="Gets the open model ready as the recipe says, and slices it">Run recipe on this model</button>
    <input bind:this={input} type="file" multiple hidden accept=".stl,.obj,.3mf,.ply,.glb,.gltf" onchange={(e) => { addFiles(e.currentTarget.files); e.currentTarget.value = '' }} />
    <div class="row">
      <button class="ghost wide" disabled={batch.running} onclick={() => input?.click()}><Icon name="plus" size={12} />Add files</button>
      {#if batch.items.length && !batch.running}<button class="ghost mini" onclick={clearBatch}>Clear</button>{/if}
    </div>
    {#if batch.items.length}
      <ul>
        {#each batch.items as i}
          <li class={i.state}>
            <span class="n" title={i.name}>{i.name}</span>
            {#if i.score !== undefined}<b>{i.score}</b>{/if}
            <i>{i.state === 'working' ? `${i.note}${resin.slicing ? ` ${Math.round(resin.progress * 100)}%` : '…'}` : i.note}</i>
          </li>
        {/each}
      </ul>
      {#if batch.running}
        <button class="ghost wide" onclick={stopBatch}>Stop</button>
      {:else}
        <button class="primary wide" disabled={!left || busy} onclick={runBatch}>Slice {left} file{left === 1 ? '' : 's'} into a folder…</button>
      {/if}
    {/if}
</ResinCard>

<style>
  .hint {
    margin: 8px 0;
    font-size: 11px;
    line-height: 1.4;
    color: var(--faint);
  }
  .row {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 6px 0;
  }
  .mini {
    height: 28px;
    padding: 0 8px;
    font-size: 11px;
  }
  .wide {
    width: 100%;
    justify-content: center;
    margin-top: 4px;
  }
  .row .wide {
    margin-top: 0;
  }
  .check {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 6px 0 4px;
    font-size: 12px;
    color: var(--muted);
  }
  select,
  input[type='text'] {
    width: 100%;
    min-width: 0;
    height: 28px;
    padding: 0 6px;
    box-sizing: border-box;
    border-radius: 6px;
    background: var(--bg);
    border: 1px solid var(--border-strong);
    color: var(--text);
    font: inherit;
    font-size: 12px;
  }
  .in {
    margin-bottom: 4px;
  }
  ul {
    list-style: none;
    margin: 8px 0;
    padding: 0;
    max-height: 220px;
    overflow: auto;
  }
  li {
    display: grid;
    grid-template-columns: 1fr auto;
    padding: 4px 0;
    border-top: 1px solid var(--border);
    font-size: 11px;
    color: var(--muted);
  }
  .n {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--text);
  }
  li i {
    grid-column: 1 / -1;
    font-style: normal;
    color: var(--faint);
  }
  li.done b {
    color: #3ee08f;
  }
  li.failed i {
    color: #ff6b6b;
  }
</style>
