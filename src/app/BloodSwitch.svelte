<script lang="ts">
  // The switch between Boaty's original engine and the Blood one.
  import { switchBlood } from './engines.svelte'
  import { theme } from './theme.svelte'
  import { engineBusy } from '../features/slicing/resin.svelte'
</script>

<button class="blood" class:on={theme.blood} role="switch" aria-checked={theme.blood} disabled={engineBusy()} title={engineBusy() ? 'Wait for the current job to finish' : ''} onclick={() => switchBlood(!theme.blood)}>
  <span class="track"><span class="knob"></span></span>
  <b>Blood engine</b><span class="now">{theme.blood ? 'on' : 'off'}</span>
</button>

<style>
  .blood { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 32px; padding: 0; border: 0; background: none; color: var(--text); font: inherit; cursor: pointer; }
  .blood:disabled { opacity: 0.6; cursor: default; }
  .track { position: relative; flex: none; width: 32px; height: 18px; border: 1px solid var(--border-strong); border-radius: 9px; background: var(--bg); }
  .knob { position: absolute; top: 2px; left: 2px; width: 12px; height: 12px; border-radius: 50%; background: var(--muted); transition: transform 0.12s; }
  .on .track { border-color: #ff3b3b; background: #b3202e; }
  .on .knob { background: #fff; transform: translateX(14px); }
  .now { color: var(--muted); }
</style>
