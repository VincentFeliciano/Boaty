<script lang="ts">
  // A model from the Models panel in 3D: small on its card, or bigger with `controls` to spin and zoom.
  import type { ModelsEntry } from '../../types/ipc'
  import type { PreviewMesh } from '../../engine/three/previewMesh.worker'
  import { previewMesh, showPreview } from './preview'
  let { entry, controls = false, onready }: { entry: ModelsEntry; controls?: boolean; onready?: (m: PreviewMesh) => void } = $props()

  let host = $state<HTMLElement | null>(null)
  let loading = $state(true)
  let error = $state('')
  $effect(() => {
    const el = host
    const e = entry
    if (!el) return
    let gone = false
    let stop: (() => void) | null = null
    loading = true
    error = ''
    previewMesh(e)
      .then((m) => {
        if (gone) return
        loading = false
        stop = showPreview(el, m, controls)
        onready?.(m)
      })
      .catch((err: Error) => {
        if (gone) return
        loading = false
        error = err.message
      })
    return () => {
      gone = true
      stop?.()
    }
  })
</script>

<span class="p3" class:controls class:loading bind:this={host}>
  {#if loading}<span class="spinner"></span>{:else if error && controls}<span class="err">Couldn’t show it: {error}</span>{/if}
</span>

<style>
  .p3 {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    background: radial-gradient(circle at 50% 40%, #1b1e24, var(--bg) 75%);
    pointer-events: none;
  }
  .p3.controls {
    pointer-events: auto;
    cursor: grab;
  }
  .p3.controls:active {
    cursor: grabbing;
  }
  /* The still picture stays in view under the spinner. */
  .p3.loading:not(.controls) {
    background: rgba(0, 0, 0, 0.35);
  }
  .err {
    padding: 12px;
    font-size: 12px;
    color: var(--muted);
    text-align: center;
  }
  .spinner {
    width: 14px;
    height: 14px;
    border: 2px solid rgba(var(--accent-rgb), 0.3);
    border-top-color: var(--accent);
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
