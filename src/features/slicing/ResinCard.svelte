<script lang="ts">
  // One titled block of the resin panel. With `fold` it opens and closes, and remembers which.
  // `advanced` cards wait behind "Show advanced options" in Guide me mode.
  import type { Snippet } from 'svelte'
  import { showAdvanced } from '../../app/guide.svelte'
  let { title, note = '', fold = '', open = false, advanced = false, children }: { title: string; note?: string; fold?: string; open?: boolean; advanced?: boolean; children: Snippet } = $props()

  const key = $derived(`boaty.resinCard.${fold}`)
  // svelte-ignore state_referenced_locally
  let shown = $state(fold ? (localStorage.getItem(key) ?? (open ? '1' : '0')) === '1' : true)
  function toggled(e: Event) {
    shown = (e.currentTarget as HTMLDetailsElement).open
    localStorage.setItem(key, shown ? '1' : '0')
  }
</script>

{#if advanced && !showAdvanced()}
  <!-- Hidden in Guide me mode until the advanced options are asked for. -->
{:else if fold}
  <details class="card" open={shown} ontoggle={toggled}>
    <summary><span class="t">{title}</span>{#if note}<span class="n">{note}</span>{/if}</summary>
    <div class="body">{@render children()}</div>
  </details>
{:else}
  <section class="card">
    <h3><span class="t">{title}</span>{#if note}<span class="n">{note}</span>{/if}</h3>
    <div class="body">{@render children()}</div>
  </section>
{/if}

<style>
  .card {
    margin: 10px 0;
    border: 1px solid var(--border);
    border-radius: var(--r-md);
    background: rgba(255, 255, 255, 0.025);
  }
  h3,
  summary {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    padding: 9px 10px;
    font-size: 12px;
    min-width: 0;
  }
  h3 {
    padding-bottom: 2px;
  }
  summary {
    cursor: pointer;
    list-style: none;
  }
  summary::-webkit-details-marker {
    display: none;
  }
  summary::after {
    content: '';
    flex: none;
    width: 6px;
    height: 6px;
    margin-right: 2px;
    border-right: 1.5px solid var(--muted);
    border-bottom: 1.5px solid var(--muted);
    transform: rotate(-45deg);
    transition: transform 0.12s;
  }
  details[open] > summary::after {
    transform: rotate(45deg);
  }
  summary:hover .t {
    color: var(--accent);
  }
  .t {
    flex: 1 0 auto;
    font-weight: 700;
    color: var(--text);
  }
  .n {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 11px;
    font-weight: 400;
    color: var(--faint);
  }
  .body {
    padding: 6px 10px 10px;
  }
  .body > :global(:last-child) {
    margin-bottom: 0;
  }
</style>
