<script lang="ts">
  // A drop of blood: the Blood engine is at work. Always red, whatever the accent colour.
  let { size = 14, off = false }: { size?: number; off?: boolean } = $props()
</script>

<svg class:off width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
  <path d="M12 1.5C12 1.5 4.5 10.2 4.5 15.2a7.5 7.5 0 0 0 15 0C19.5 10.2 12 1.5 12 1.5z" />
  {#if !off}<path class="shine" d="M8.3 15.4a3.9 3.9 0 0 0 2.9 3.7" />{/if}
</svg>

<style>
  svg { display: block; flex: none; fill: #e0202f; filter: drop-shadow(0 0 4px rgba(224, 32, 47, 0.6)); }
  .shine { fill: none; stroke: #ffb3b3; stroke-width: 1.8; stroke-linecap: round; }
  svg.off { fill: none; stroke: var(--muted); stroke-width: 2; filter: none; }
</style>
