<script lang="ts">
  import { onMount } from 'svelte'
  import { sl } from './store.svelte'
  import Icon from '../../components/Icon.svelte'
  import ResinCard from './ResinCard.svelte'
  import { guide, setMore } from '../../app/guide.svelte'
  import ResinOrient from './ResinOrient.svelte'
  import ResinBoosts from './ResinBoosts.svelte'
  import ResinRace from './ResinRace.svelte'
  import ResinSupports from './ResinSupports.svelte'
  import ResinLayers from './ResinLayers.svelte'
  import ResinBatch from './ResinBatch.svelte'
  import ResinCheck from './ResinCheck.svelte'
  import PricesEditor from '../../components/PricesEditor.svelte'
  import { fmtMoney, prices, printCost } from '../../app/costs.svelte'
  import { fmtBytes } from '../../app/format'
  import { formatOf, RESIN_FORMATS, RESIN_PRINTERS, type ResinFormat, type ResinPrinter, type ResinSettings } from '../../engine/resin/printers'
  import { activeModel, ws } from '../workspace/store.svelte'
  import {
    cancelResinSlice,
    choosePrinter,
    clearResult,
    makeExposureTest,
    pickIsland,
    resetSettings,
    resin,
    resinPrinter,
    saveResin,
    setHollow,
    toggleSupportView,
    sendResin,
    chooseSendTo,
    setCustom,
    setSetting,
    applyProfile,
    deleteProfile,
    saveProfile,
    supportIslands,
    deleteIsland,
    sliceResinModel,
    goStep,
    type ResinStep,
  } from './resin.svelte'
  import { clearPicks, pick, startPick, stopPick, type PickKind } from './resinPick.svelte'

  const printer = $derived(resinPrinter())
  onMount(() => {
    void window.api.printers.list().then((p) => (sl.printers = p))
  })
  const wifi = $derived(sl.printers.filter((p) => p.kind === 'elegoo'))
  const sendTo = $derived(wifi.find((p) => p.id === resin.sendTo) ?? wifi[0])
  const s = $derived(resin.settings)
  const hol = $derived(resin.hollow)
  let profileName = $state('')
  const profileChanged = $derived(!!resin.profile && !!resin.profiles[resin.profile] && JSON.stringify(resin.profiles[resin.profile]) !== JSON.stringify({ ...resin.profiles[resin.profile], ...s }))
  function newProfile() {
    saveProfile(profileName)
    profileName = ''
  }
  function setHol(key: 'wall' | 'wallTop' | 'diameter' | 'infillCell' | 'infillBar', e: Event, min: number, max: number) {
    const el = e.currentTarget as HTMLInputElement
    const v = Number(el.value)
    if (Number.isFinite(v) && v >= min && v <= max) setHollow(key, v)
    else el.value = String(resin.hollow[key])
  }
  function band(i: number, key: 'from' | 'to' | 'exposure', e: Event) {
    const v = Number((e.currentTarget as HTMLInputElement).value)
    if (!Number.isFinite(v) || v < 0) return
    setSetting('bands', s.bands.map((b, k) => (k === i ? { ...b, [key]: v } : b)))
  }
  const r = $derived(resin.result)
  const pxUm = $derived(`${((printer.sizeX / printer.resX) * 1000).toFixed(0)} × ${((printer.sizeY / printer.resY) * 1000).toFixed(0)} µm`)

  // A result belongs to the model it was sliced from.
  $effect(() => {
    if (r && r.modelId !== ws.activeId) clearResult()
  })

  /** Guide me: why each step matters, in a sentence or two. */
  const WHY: Record<ResinStep, string> = {
    setup: 'Pick your printer so the layers match its screen. The exposure decides how long each layer is cured: on a new resin, print the exposure test first.',
    model: 'Resin prints hang upside down from the plate, so the way the model faces decides where supports go and how hard each layer pulls. Auto-orient picks a good angle. Hollowing big solid parts saves resin.',
    supports: 'Anything that would start in mid-air needs a support under it, or it prints onto the film and fails. Pick how thick the supports are and how many, press Add supports and look them over in 3D. Point at a setting to see what it changes on the model.',
    print: 'Slice to make the file your printer reads. Check “Will it print?” for islands, then save the file to the USB stick or send it over Wi-Fi.',
  }
  const STEPS: [ResinStep, string][] = [
    ['setup', 'Setup'],
    ['model', 'Model'],
    ['supports', 'Supports'],
    ['print', 'Print'],
  ]
  const nextStep = $derived(STEPS[STEPS.findIndex(([id]) => id === resin.step) + 1] ?? null)
  const hasAdvanced = $derived(resin.step === 'setup' || resin.step === 'supports')
  async function slice() {
    await sliceResinModel()
    if (resin.result) goStep('print')
  }
  async function testPrint() {
    await makeExposureTest()
    if (resin.result) goStep('print')
  }

  const num = (e: Event) => Number((e.currentTarget as HTMLInputElement).value)
  function setNum<K extends keyof ResinSettings>(key: K, e: Event, min: number, max: number) {
    const v = num(e)
    if (Number.isFinite(v) && v >= min && v <= max) setSetting(key, v as ResinSettings[K])
    else (e.currentTarget as HTMLInputElement).value = String(resin.settings[key])
  }
  function setPrinterNum(key: keyof ResinPrinter, e: Event, min: number, max: number, int = false) {
    const v = num(e)
    if (Number.isFinite(v) && v >= min && v <= max && (!int || Number.isInteger(v))) setCustom(key, v as never)
    else (e.currentTarget as HTMLInputElement).value = String(resin.custom[key])
  }
  const fmtDur = (sec: number) => {
    const h = Math.floor(sec / 3600)
    const m = Math.round((sec % 3600) / 60)
    return h ? `${h}h ${m}m` : `${m}m`
  }
  const pct = (n: number) => `${Math.round(n * 100)}%`
  const placed = $derived(pick.modelId === ws.activeId ? { drain: pick.drains.length, support: pick.supports.length } : { drain: 0, support: 0 })
  const togglePick = (k: PickKind) => (pick.kind === k && ws.tool === 'pin' ? stopPick() : startPick(k))
</script>

<div class="steps" role="tablist" aria-label="Resin steps">
  {#each STEPS as [id, label], i}
    <button role="tab" aria-selected={resin.step === id} class:on={resin.step === id} onclick={() => goStep(id)}><i>{i + 1}</i>{label}</button>
  {/each}
</div>

<div class="scroll">
  <ResinRace />
  {#if guide.on}<p class="why">{WHY[resin.step]}</p>{/if}
  {#if resin.step === 'setup'}
    <p class="lead">Your printer and resin. Set once, then move on.</p>
    <ResinCard title="Printer" note={printer.name} fold="printer" open>
    <label class="field">
      <select aria-label="Printer" value={resin.printerId} onchange={(e) => choosePrinter(e.currentTarget.value)}>
        {#each RESIN_PRINTERS as p}<option value={p.id}>{p.name}</option>{/each}
        <option value="custom">Custom (type the screen specs)</option>
      </select>
    </label>
    {#if resin.printerId === 'custom'}
      <div class="grid2">
        <label class="field"><span>Screen width <i>px</i></span><input type="number" min="500" max="30000" step="1" value={resin.custom.resX} onchange={(e) => setPrinterNum('resX', e, 500, 30000, true)} /></label>
        <label class="field"><span>Screen height <i>px</i></span><input type="number" min="500" max="30000" step="1" value={resin.custom.resY} onchange={(e) => setPrinterNum('resY', e, 500, 30000, true)} /></label>
        <label class="field"><span>Plate width <i>mm</i></span><input type="number" min="20" max="600" step="0.01" value={resin.custom.sizeX} onchange={(e) => setPrinterNum('sizeX', e, 20, 600)} /></label>
        <label class="field"><span>Plate depth <i>mm</i></span><input type="number" min="20" max="600" step="0.01" value={resin.custom.sizeY} onchange={(e) => setPrinterNum('sizeY', e, 20, 600)} /></label>
        <label class="field"><span>Max height <i>mm</i></span><input type="number" min="20" max="600" step="1" value={resin.custom.sizeZ} onchange={(e) => setPrinterNum('sizeZ', e, 20, 600)} /></label>
      </div>
    {/if}
    <p class="hint small mono">{printer.resX} × {printer.resY} px · {printer.sizeX} × {printer.sizeY} × {printer.sizeZ} mm · {pxUm} pixels</p>
    {#if resin.printerId === 'custom'}
      <label class="field">
        <span>File type</span>
        <select value={formatOf(resin.custom)} onchange={(e) => setCustom('format', e.currentTarget.value as ResinFormat)}>
          {#each Object.entries(RESIN_FORMATS) as [id, f]}<option value={id}>{f.label}</option>{/each}
        </select>
      </label>
    {/if}
    <p class="hint small">Writes {RESIN_FORMATS[formatOf(printer)].label} files. Check that the screen resolution matches your printer’s; it won’t open a file made for a different screen.</p>
    </ResinCard>

    <ResinCard title="Resin and exposure" note={resin.profile}>
      <p class="hint small gap">Take these from your resin’s bottle or a test print.</p>
    <div class="profiles">
      <select aria-label="Resin profile" value={resin.profile} onchange={(e) => applyProfile(e.currentTarget.value)}>
        <option value="">{Object.keys(resin.profiles).length ? 'Resin profile…' : 'No saved resin profiles'}</option>
        {#each Object.keys(resin.profiles).sort() as n}<option value={n}>{n}{n === resin.profile && profileChanged ? ' (changed)' : ''}</option>{/each}
      </select>
      {#if resin.profile}
        <button class="ghost mini-btn" title="Save these settings over {resin.profile}" disabled={!profileChanged} onclick={() => saveProfile(resin.profile)}>Update</button>
        <button class="ghost mini-btn" title="Delete the profile {resin.profile}" aria-label="Delete profile" onclick={() => deleteProfile(resin.profile)}><Icon name="trash" size={12} /></button>
      {/if}
    </div>
    <div class="profiles">
      <input type="text" maxlength="60" placeholder="Save these settings as… (your resin's name)" bind:value={profileName} onkeydown={(e) => e.key === 'Enter' && newProfile()} />
      <button class="ghost mini-btn" disabled={!profileName.trim()} onclick={newProfile}>Save</button>
    </div>
    <div class="grid2">
      <label class="field"><span>Layer height <i>mm</i></span><input type="number" min="0.01" max="0.3" step="0.01" value={s.layerHeight} onchange={(e) => setNum('layerHeight', e, 0.01, 0.3)} /></label>
      <label class="field"><span>Exposure <i>s</i></span><input type="number" min="0.1" max="60" step="0.1" value={s.exposure} onchange={(e) => setNum('exposure', e, 0.1, 60)} /></label>
      <label class="field"><span>Bottom exposure <i>s</i></span><input type="number" min="1" max="200" step="1" value={s.bottomExposure} onchange={(e) => setNum('bottomExposure', e, 1, 200)} /></label>
      <label class="field"><span>Bottom layers</span><input type="number" min="1" max="50" step="1" value={s.bottomLayers} onchange={(e) => setNum('bottomLayers', e, 1, 50)} /></label>
    </div>
      <p class="right"><button class="link" onclick={resetSettings}>Reset all print settings</button></p>
    </ResinCard>

    <ResinCard title="New resin?" note="exposure test print" fold="test">
    <p class="hint">
      Print the exposure test: five small pieces side by side, from 60% to 140% of the exposure above. Pick the one with crisp pins and open holes,
      then use its time.
    </p>
    <button class="ghost wide test-btn" disabled={resin.slicing} onclick={testPrint}><Icon name="target" size={14} />Make exposure test print</button>
    </ResinCard>

    <ResinCard advanced title="Lift and waits" note="{s.liftDistance} mm at {s.liftSpeed} mm/min" fold="lift">
    <div class="grid2">
      <label class="field"><span>Lift <i>mm</i></span><input type="number" min="1" max="20" step="0.5" value={s.liftDistance} onchange={(e) => setNum('liftDistance', e, 1, 20)} /></label>
      <label class="field"><span>Lift speed <i>mm/min</i></span><input type="number" min="10" max="600" step="5" value={s.liftSpeed} onchange={(e) => setNum('liftSpeed', e, 10, 600)} /></label>
      <label class="field"><span>Bottom lift <i>mm</i></span><input type="number" min="1" max="20" step="0.5" value={s.bottomLiftDistance} onchange={(e) => setNum('bottomLiftDistance', e, 1, 20)} /></label>
      <label class="field"><span>Bottom lift speed <i>mm/min</i></span><input type="number" min="10" max="600" step="5" value={s.bottomLiftSpeed} onchange={(e) => setNum('bottomLiftSpeed', e, 10, 600)} /></label>
      <label class="field"><span>Retract speed <i>mm/min</i></span><input type="number" min="10" max="600" step="5" value={s.retractSpeed} onchange={(e) => setNum('retractSpeed', e, 10, 600)} /></label>
      <label class="field"><span>Light-off wait <i>s</i></span><input type="number" min="0" max="30" step="0.1" value={s.lightOff} onchange={(e) => setNum('lightOff', e, 0, 30)} /></label>
    </div>
      <p class="hint small">Lift slowly off the film, then fast; come back fast, then slowly for the last part. 0 mm turns a second stage off.</p>
      <div class="grid2">
        <label class="field"><span>Second lift <i>mm</i></span><input type="number" min="0" max="20" step="0.5" value={s.lift2Distance} onchange={(e) => setNum('lift2Distance', e, 0, 20)} /></label>
        <label class="field"><span>Second lift speed <i>mm/min</i></span><input type="number" min="10" max="900" step="5" value={s.lift2Speed} onchange={(e) => setNum('lift2Speed', e, 10, 900)} /></label>
        <label class="field"><span>Slow last retract <i>mm</i></span><input type="number" min="0" max="20" step="0.5" value={s.retract2Distance} onchange={(e) => setNum('retract2Distance', e, 0, 20)} /></label>
        <label class="field"><span>Slow retract speed <i>mm/min</i></span><input type="number" min="10" max="900" step="5" value={s.retract2Speed} onchange={(e) => setNum('retract2Speed', e, 10, 900)} /></label>
        <label class="field"><span>Wait before lift <i>s</i></span><input type="number" min="0" max="30" step="0.1" value={s.restBeforeLift} onchange={(e) => setNum('restBeforeLift', e, 0, 30)} /></label>
        <label class="field"><span>Wait after lift <i>s</i></span><input type="number" min="0" max="30" step="0.1" value={s.restAfterLift} onchange={(e) => setNum('restAfterLift', e, 0, 30)} /></label>
        <label class="field"><span>Wait after retract <i>s</i></span><input type="number" min="0" max="30" step="0.1" value={s.restAfterRetract} onchange={(e) => setNum('restAfterRetract', e, 0, 30)} /></label>
      </div>
    </ResinCard>

    <ResinCard advanced title="Light and edges" note={s.antialias ? 'smooth edges' : ''} fold="light">
    <div class="grid2">
      <label class="field" title="Layers after the bottom ones whose exposure steps down evenly to the normal exposure"><span>Transition layers</span><input type="number" min="0" max="50" step="1" value={s.transitionLayers} onchange={(e) => setNum('transitionLayers', e, 0, 50)} /></label>
      <label class="field" title="UV light power for normal layers: 255 is full power"><span>Light power <i>1–255</i></span><input type="number" min="1" max="255" step="1" value={s.lightPwm} onchange={(e) => setNum('lightPwm', e, 1, 255)} /></label>
      <label class="field" title="UV light power for the bottom layers"><span>Bottom light power <i>1–255</i></span><input type="number" min="1" max="255" step="1" value={s.bottomLightPwm} onchange={(e) => setNum('bottomLightPwm', e, 1, 255)} /></label>
    </div>
    <label class="check">
      <input type="checkbox" checked={s.antialias} onchange={(e) => setSetting('antialias', e.currentTarget.checked)} />
      Smooth edges (anti-aliasing)
      <select class="mini" value={String(s.aaLevel)} disabled={!s.antialias} title="Grey levels used to smooth edges" onchange={(e) => setSetting('aaLevel', Number(e.currentTarget.value))}>
        <option value="2">x2</option>
        <option value="4">x4</option>
        <option value="8">x8</option>
        <option value="16">x16</option>
        <option value="0">Full</option>
      </select>
    </label>
    <div class="grid2">
      <label class="field" title="Grows (+) or shrinks (−) every outline, to make up for resin curing wider than the light: shrink if holes close up and parts come out big"><span>XY compensation <i>mm</i></span><input type="number" min="-0.3" max="0.3" step="0.01" value={s.xyComp} onchange={(e) => setNum('xyComp', e, -0.3, 0.3)} /></label>
      <label class="field" title="Extra on the bottom layers only. Their long exposure makes them bulge (elephant foot): try −0.1"><span>Bottom layers XY <i>mm</i></span><input type="number" min="-0.5" max="0.3" step="0.01" value={s.bottomXyComp ?? 0} onchange={(e) => setNum('bottomXyComp', e, -0.5, 0.3)} /></label>
      <label class="field" title="Overhangs and the roofs of sideways holes grow down into the gap as light cures past each layer. This leaves out their first layers to make up for it: raise it if sideways holes come out oval. 0 = off"><span>Z compensation <i>mm</i></span><input type="number" min="0" max="1" step="0.05" value={s.zComp ?? 0} onchange={(e) => setNum('zComp', e, 0, 1)} /></label>
      <label class="field" title="Softens every edge over this many pixels into grey, which hides layer-image pixel steps on most resins"><span>Edge blur <i>px</i></span><input type="number" min="0" max="4" step="1" value={s.blur} onchange={(e) => setNum('blur', e, 0, 4)} /></label>
    </div>
    <label class="check" title="Leave this on. The printer's screen lights the print from below, so the images have to be mirrored for the print to match the model. Turn it off only if your prints come out backwards">
      <input type="checkbox" checked={s.mirror} onchange={(e) => setSetting('mirror', e.currentTarget.checked)} />
      Mirror layer images
    </label>
    {#if !s.mirror}<p class="hint small">Off: on most printers, text and pictures will print backwards.</p>{/if}
    </ResinCard>

    <ResinCard advanced title="Different settings on some layers" note={s.bands?.length || s.slowArea ? 'on' : ''} fold="bands">
      <p class="hint small">Exposure between two heights, for example longer on thin pins or shorter on fine text.</p>
      {#each s.bands ?? [] as b, i}
        <div class="band">
          <input type="number" min="0" step="0.5" aria-label="From height" value={b.from} onchange={(e) => band(i, 'from', e)} />–<input type="number" min="0" step="0.5" aria-label="To height" value={b.to} onchange={(e) => band(i, 'to', e)} />
          <span>mm</span><input type="number" min="0.1" max="120" step="0.1" aria-label="Exposure" value={b.exposure} onchange={(e) => band(i, 'exposure', e)} /><span>s</span>
          <button class="link" aria-label="Remove" onclick={() => setSetting('bands', s.bands.filter((_, k) => k !== i))}>✕</button>
        </div>
      {/each}
      <button class="ghost mini-btn" onclick={() => setSetting('bands', [...(s.bands ?? []), { from: (s.bands ?? []).at(-1)?.to ?? 0, to: ((s.bands ?? []).at(-1)?.to ?? 0) + 5, exposure: s.exposure }])}>Add a height range</button>
      <div class="grid2">
        <label class="field" title="Layers that would pull harder than a solid round layer of this size lift slower, just enough to pull no harder; the slow lift is the slowest they go. Wide solid layers slow down most, thin walls and outlines hardly at all. 0 turns it off."><span>Lift slowly above <i>cm²</i></span><input type="number" min="0" max="500" step="1" value={s.slowArea ?? 0} onchange={(e) => setNum('slowArea', e, 0, 500)} /></label>
        <label class="field"><span>Slow lift <i>mm/min</i></span><input type="number" min="5" max="300" step="5" value={s.slowSpeed ?? 30} disabled={!s.slowArea} onchange={(e) => setNum('slowSpeed', e, 5, 300)} /></label>
      </div>
      <p class="hint small">These use the printer’s per-layer settings. Some older firmware ignores them.</p>
    </ResinCard>
  {:else if resin.step === 'model'}
    <p class="lead">Turn the model the right way up, and hollow it to save resin.</p>
    <ResinOrient />
    <ResinBoosts />
    <ResinCard title="Hollowing" note={hol.enabled ? `${hol.wall} mm walls` : 'off'} fold="hollow" open>
    <label class="check">
      <input type="checkbox" checked={hol.enabled} onchange={(e) => setHollow('enabled', e.currentTarget.checked)} />
      Hollow the model
    </label>
    <p class="hint small gap">Saves resin on big solid parts.</p>
    {#if hol.enabled}
      <div class="grid2">
        <label class="field"><span>{hol.wallTop ? 'Wall at the bottom' : 'Wall'} <i>mm</i></span><input type="number" min="0.8" max="10" step="0.1" value={hol.wall} onchange={(e) => setHol('wall', e, 0.8, 10)} /></label>
        <label class="field" title="Walls change evenly from bottom to top. 0 keeps them even."><span>Wall at the top <i>mm, 0 = same</i></span><input type="number" min="0" max="10" step="0.1" value={hol.wallTop ?? 0} onchange={(e) => setHol('wallTop', e, 0, 10)} /></label>
        <label class="field"><span>Drain hole <i>mm</i></span><input type="number" min="1" max="10" step="0.5" value={hol.diameter} disabled={!hol.drain} onchange={(e) => setHol('diameter', e, 1, 10)} /></label>
      </div>
      <div class="grid2">
        <label class="field" title="A lattice of struts inside keeps thin walls from flexing and caving in. It prints without supports and lets resin drain.">
          <span>Inside</span>
          <select value={hol.infill ?? 'none'} onchange={(e) => setHollow('infill', e.currentTarget.value as 'none' | 'lattice')}>
            <option value="none">Empty</option>
            <option value="lattice">Lattice</option>
          </select>
        </label>
        {#if hol.infill === 'lattice'}
          <label class="field"><span>Lattice cell <i>mm</i></span><input type="number" min="3" max="30" step="0.5" value={hol.infillCell} onchange={(e) => setHol('infillCell', e, 3, 30)} /></label>
          <label class="field"><span>Strut <i>mm</i></span><input type="number" min="0.4" max="3" step="0.1" value={hol.infillBar} onchange={(e) => setHol('infillBar', e, 0.4, 3)} /></label>
        {/if}
      </div>
      <label class="check">
        <input type="checkbox" checked={hol.drain} onchange={(e) => setHollow('drain', e.currentTarget.checked)} />
        Drain holes in the floor
        <select class="mini" value={String(hol.holes)} disabled={!hol.drain} onchange={(e) => setHollow('holes', Number(e.currentTarget.value))}>
          <option value="1">1</option>
          <option value="2">2</option>
        </select>
      </label>
      {#if hol.drain}
        <div class="profiles">
          <button class="ghost mini-btn" class:on={pick.kind === 'drain' && ws.tool === 'pin'} disabled={!activeModel()} onclick={() => togglePick('drain')}>
            {pick.kind === 'drain' && ws.tool === 'pin' ? 'Done placing' : 'Place drain holes'}
          </button>
          {#if placed.drain}<span class="hint small">{placed.drain} placed <button class="link" onclick={() => clearPicks('drain')}>Clear</button></span>{/if}
        </div>
        {#if pick.kind === 'drain' && ws.tool === 'pin'}
          <p class="hint small">Click the model where a hole should go (up to 4): it is drilled up through the floor below that spot.</p>
        {/if}
      {/if}
    {/if}
    </ResinCard>
  {:else if resin.step === 'supports'}
    <p class="lead">Hold up whatever would start in mid-air. Already supported? Skip this.</p>
    <ResinSupports />
  {:else}
    {#if r}
      <ResinCard title={r.test ? 'Exposure test' : 'Sliced'} note={r.printer.name}>
      {#if r.test}
        <ol class="levels">
          {#each r.test as t, i}<li><span class="mono">{'•'.repeat(i + 1)}</span><b class="mono">{t} s</b></li>{/each}
        </ol>
        <p class="hint small">Count the dots on each piece to find its time. Too short: thin pins are missing. Too long: small holes close up.</p>
      {/if}
      <div class="stats">
        <div><span class="k">Time</span><span class="v mono">{fmtDur(r.printSeconds)}</span></div>
        <div><span class="k">Resin</span><span class="v mono">{(r.volumeMm3 / 1000).toFixed(1)} ml</span></div>
        <div><span class="k">Weight</span><span class="v mono">{r.weightG.toFixed(1)} g</span></div>
        <div><span class="k">Layers</span><span class="v mono">{r.layers}</span></div>
        <div class="cost" title="Resin{prices.kwh > 0 ? ' plus electricity' : ''}, at your prices">
          <span class="k">Cost</span><span class="v mono">{fmtMoney(printCost('resin', r.volumeMm3 / 1000, r.printSeconds)?.total)}</span>
        </div>
      </div>
      {#if r.support}
        <p class="note">
          <b>{r.support.count}</b> supports{r.support.onModel ? ` (${r.support.onModel} standing on the model)` : ''}, {r.support.lift ? `model raised ${r.support.lift} mm` : 'model flat on the plate'}{r.support.fixes ? `, ${r.support.fixes} of them added to clear islands` : ''}.
          <label class="inline"><input type="checkbox" checked={resin.showSupports} onchange={(e) => toggleSupportView(e.currentTarget.checked)} />Show in 3D</label>
        </p>
      {/if}
      {#if r.hollow}
        {#if r.hollow.cavity}
          <p class="note">Hollowed: saves <b>{(r.hollow.savedMm3 / 1000).toFixed(1)} ml</b> of resin{r.hollow.holes ? `, ${r.hollow.holes} drain hole${r.hollow.holes > 1 ? 's' : ''} in the floor` : ''}.</p>
          {#if r.hollow.blocked}
            <p class="err">No drain hole could open: the floor sits on the plate. Turn on supports so the model is raised, or resin stays trapped inside and can crack the print.</p>
          {:else if !r.hollow.drain}
            <p class="err">Without drain holes the uncured resin stays trapped inside and can crack the print later.</p>
          {/if}
        {:else}
          <p class="hint small">Nothing was thick enough to hollow with {resin.hollow.wall} mm walls, so it prints solid.</p>
        {/if}
      {/if}
      <PricesEditor kind="resin" />
      </ResinCard>
      {#if !r.test}
        <ResinCard title="Will it print?">
      <ResinCheck />
      {#if r.test}
        <!-- The test print has no islands to check. -->
      {:else if r.islandCount}
        <div class="islands">
          <p class="warn-line">
            <Icon name="alert" size={14} />
            <span><b>{r.islandCount} island{r.islandCount === 1 ? '' : 's'}</b>: spots that start in mid-air with nothing under them. They stick to the film or float in the vat. Add a support under each.</span>
          </p>
          <ul>
            {#each r.islands.slice(0, 60) as isl, i}
              <li>
                <button class:on={resin.island === i} onclick={() => pickIsland(i)} title="Show this island ({isl.z.toFixed(2)} mm above the plate)">
                  <span class="mono">Layer {isl.layer + 1}</span>
                  <span class="mono dim2">{isl.z.toFixed(2)} mm · {isl.areaMm2 < 0.1 ? isl.areaMm2.toFixed(3) : isl.areaMm2.toFixed(1)} mm²</span>
                  <Icon name="target" size={12} />
                </button>
              </li>
            {/each}
          </ul>
          {#if r.islandCount > 60}<p class="hint small">Showing the first 60.</p>{/if}
          {#if resin.island >= 0}<button class="ghost test-btn wide" onclick={() => deleteIsland(resin.island)} title="Takes it out of the layers, with everything above it that stands on nothing else">Take out the picked island</button>{/if}
          <button class="ghost test-btn wide" onclick={supportIslands} title="Put a support under each island and slice again">Add supports to islands</button>
        </div>
      {/if}
        </ResinCard>
      {/if}
      <ResinCard title="Layers" note={`${r.layers} layers`} fold="layers" open>
      <ResinLayers />
      </ResinCard>
      <ResinCard title="Save">
      {#if resin.thumb}
        <div class="thumb"><img src={resin.thumb} alt="What the printer shows for this file" /><p class="hint small">The picture the printer shows{r.support ? `, with all ${r.support.count} supports in blue` : '. No supports in this file'}.</p></div>
      {/if}
      <button class="ghost wide" disabled={resin.saving} onclick={saveResin}>
        {#if resin.saving}<span class="spinner"></span>{resin.saved === null ? 'Saving…' : resin.saved < 1 ? `Saving ${pct(resin.saved)}` : 'Finishing…'}{:else}<Icon name="save" size={15} />Save .{RESIN_FORMATS[formatOf(r.printer)].ext} file{/if}
      </button>
      <p class="hint small mono">{r.name}.{RESIN_FORMATS[formatOf(r.printer)].ext} · {fmtBytes(r.bytes)}</p>
      {#if resin.saving && resin.saved !== null}
        <div class="bar"><span style:width={pct(resin.saved)}></span></div>
        <p class="hint small">Writing to the drive. The file is called .partial until it is complete; leave the USB stick in.</p>
      {/if}
      {#if resin.savedPath}
        <p class="ok">
          Saved. Copy it to the printer’s USB stick.
          <button class="link" onclick={() => resin.savedPath && window.api.resin.reveal(resin.savedPath)}>Show in folder</button>
        </p>
      {/if}
      {#if resin.saveError}<p class="err">{resin.saveError}</p>{/if}

      </ResinCard>
      <ResinCard title="Send over Wi-Fi" fold="send" open>
        <p class="right"><button class="link" onclick={() => (sl.managePrinters = true)}>{wifi.length ? 'Printers' : 'Add printer'}</button></p>
        {#if wifi.length && sendTo}
          {#if wifi.length > 1}
            <label class="field">
              <span>Send to</span>
              <select value={sendTo.id} onchange={(e) => chooseSendTo(e.currentTarget.value)}>
                {#each wifi as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
              </select>
            </label>
          {/if}
          <label class="check">
            <input type="checkbox" checked={resin.startPrint} onchange={(e) => (resin.startPrint = e.currentTarget.checked)} />
            Start printing when it arrives
          </label>
          <button class="ghost wide" disabled={resin.sending} onclick={() => sendResin(sendTo.id, sendTo.name)}>
            {#if resin.sending}<span class="spinner"></span>Sending…{:else}<Icon name="send" size={14} />Send to {sendTo.name}{/if}
          </button>
          {#if resin.sendResult}<p class={resin.sendResult.ok ? 'ok' : 'err'}>{resin.sendResult.detail}</p>{/if}
          {#if resin.startPrint}<p class="hint small">Check the vat has resin and the plate is clean before it starts.</p>{/if}
        {:else}
          <p class="hint small">Elegoo printers on your network (Saturn 4 / Mars 5 series) can take the file straight from here. Add one with its address from the printer’s screen.</p>
        {/if}
      </ResinCard>
    {:else}
      <p class="lead">Nothing sliced yet. Press Slice below: the print time, resin, checks and layers show up here, with Save and Send.</p>
      <ResinCard title="What will be sliced">
        <ul class="sum">
          <li><span>Printer</span><button class="link" onclick={() => goStep('setup')}>{printer.name}</button></li>
          <li><span>Resin</span><button class="link" onclick={() => goStep('setup')}>{resin.profile || `${s.layerHeight} mm, ${s.exposure} s`}</button></li>
          <li><span>Hollow</span><button class="link" onclick={() => goStep('model')}>{hol.enabled ? `${hol.wall} mm walls` : 'No'}</button></li>
          <li><span>Supports</span><button class="link" onclick={() => goStep('supports')}>{resin.built ? resin.built.count : resin.supports.enabled ? 'Yes' : placed.support ? `${placed.support} by hand` : 'No'}</button></li>
        </ul>
      </ResinCard>
    {/if}
    <ResinBatch />
  {/if}
  {#if guide.on && hasAdvanced}
    <button class="more-opts" onclick={() => setMore(!guide.more)}>
      {guide.more ? 'Hide the advanced options' : 'Show the advanced options'}
      {#if !guide.more}<span>The usual values suit most prints</span>{/if}
    </button>
  {/if}
  {#if nextStep}
    <button class="next-step" onclick={() => goStep(nextStep[0])}>Next: {nextStep[1]} <Icon name="forward" size={14} /></button>
  {/if}
</div>

<footer class="foot">
  {#if resin.error}<p class="err pad">{resin.error}</p>{/if}
  {#if resin.building}
    <div class="bar"><span style:width={pct(resin.progress)}></span></div>
    <button class="ghost wide" onclick={cancelResinSlice}><span class="spinner"></span>Adding supports {pct(resin.progress)} · Cancel</button>
  {:else if resin.slicing}
    <div class="bar"><span style:width={pct(resin.progress)}></span></div>
    <button class="primary wide" onclick={cancelResinSlice}><span class="spinner"></span>Slicing {pct(resin.progress)} · Cancel</button>
  {:else}
    <button class="primary wide" disabled={!activeModel() || resin.orient.busy} onclick={slice}>
      <Icon name="layers" size={15} />{r ? 'Slice again' : 'Slice'}
    </button>
  {/if}
  <p class="note">Boaty’s own resin slicer · Elegoo .goo, Chitubox .ctb and Anycubic Photon Workshop files</p>
</footer>

<style>
  .note {
    margin: 8px 0 0;
    font-size: 12px;
    color: var(--muted);
    line-height: 1.5;
  }
  .note b {
    color: var(--text);
  }
  .inline {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    margin-left: 6px;
    color: var(--accent);
    cursor: pointer;
  }
  select.mini {
    margin-left: auto;
    height: 22px;
    padding: 0 4px;
    border-radius: 4px;
    background: var(--bg);
    border: 1px solid var(--border-strong);
    color: var(--text);
    font: inherit;
    font-size: 11px;
  }
  .steps {
    flex: none;
    display: flex;
    margin: 8px 12px 0;
    border-bottom: 1px solid var(--border);
  }
  .steps button {
    flex: 1 1 auto;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    height: 34px;
    padding: 0 2px;
    border: 0;
    border-bottom: 2px solid transparent;
    background: none;
    color: var(--muted);
    font: inherit;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .steps i {
    font-style: normal;
    font-size: 10px;
    color: var(--faint);
  }
  .steps button:hover {
    color: var(--text);
  }
  .steps button.on,
  .steps button.on i {
    color: var(--accent);
  }
  .steps button.on {
    border-bottom-color: var(--accent);
  }
  .thumb {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 8px;
  }
  .thumb img {
    width: 92px;
    height: 92px;
    border-radius: 6px;
    border: 1px solid var(--border);
  }
  .hint.gap {
    margin: 0 0 8px;
  }
  .why {
    margin: 12px 2px 0;
    padding: 8px 10px;
    border-left: 2px solid var(--accent);
    border-radius: 0 var(--r-sm) var(--r-sm) 0;
    background: rgba(var(--accent-rgb), 0.06);
    font-size: 12.5px;
    line-height: 1.5;
    color: var(--text);
  }
  .more-opts {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    width: 100%;
    margin: 12px 0 0;
    padding: 8px;
    border: 1px dashed var(--border-strong);
    border-radius: var(--r-md);
    background: transparent;
    color: var(--muted);
    font: inherit;
    font-size: 12px;
    cursor: pointer;
  }
  .more-opts:hover {
    color: var(--accent);
    border-color: var(--neon-line);
  }
  .more-opts span {
    font-size: 11px;
    color: var(--faint);
  }
  .next-step {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    width: 100%;
    height: 36px;
    margin: 12px 0 14px;
    border: 1px solid var(--accent);
    border-radius: var(--r-md);
    background: rgba(var(--accent-rgb), 0.1);
    color: var(--accent);
    font: inherit;
    font-size: 13px;
    font-weight: 700;
    cursor: pointer;
  }
  .next-step:hover {
    background: rgba(var(--accent-rgb), 0.2);
    box-shadow: var(--glow-sm);
  }
  .lead {
    margin: 12px 2px 0;
    font-size: 12px;
    line-height: 1.45;
    color: var(--muted);
  }
  .right {
    margin: 0 0 6px;
    text-align: right;
  }
  .sum {
    list-style: none;
    margin: 0;
    padding: 0;
    font-size: 12px;
  }
  .sum li {
    display: flex;
    justify-content: space-between;
    gap: 10px;
    padding: 4px 0;
    color: var(--muted);
  }
  .check {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 6px 0 8px;
    font-size: 12px;
    color: var(--muted);
  }
  .scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0 12px;
  }
  .hint {
    margin: 6px 0 0;
    font-size: 12px;
    color: var(--muted);
    line-height: 1.45;
  }
  .hint.small {
    font-size: 11px;
    color: var(--faint);
  }
  .err {
    margin: 8px 0 0;
    font-size: 12px;
    color: var(--danger);
  }
  .ok {
    margin: 8px 0 0;
    font-size: 12px;
    color: var(--ok);
  }
  .foot .pad {
    margin: 0;
  }
  .wide {
    width: 100%;
    justify-content: center;
  }
  .primary.wide {
    height: 36px;
    margin-top: 10px;
  }
  .foot .primary.wide {
    margin-top: 0;
  }
  .bar {
    height: 6px;
    border-radius: 3px;
    background: var(--bg);
    border: 1px solid var(--border-strong);
    overflow: hidden;
  }
  .bar span {
    display: block;
    height: 100%;
    background: var(--accent);
    box-shadow: var(--glow-sm);
    transition: width 0.25s;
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
  }
  select:focus,
  input:focus {
    border-color: var(--neon-line);
    box-shadow: var(--glow-sm);
  }
  select option {
    background: var(--panel);
  }
  .grid2 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0 8px;
  }
  .check {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    color: var(--muted);
    margin: 2px 0 8px;
  }
  .check input {
    accent-color: var(--accent);
  }
  .link {
    color: var(--accent);
    font-size: 11px;
    letter-spacing: 0;
    text-transform: none;
    font-weight: 600;
  }
  .link:hover {
    text-shadow: var(--glow-text);
  }
  .stats {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }
  .stats .cost {
    grid-column: span 2;
  }
  .stats > div {
    display: flex;
    flex-direction: column;
    padding: 7px 8px;
    border-radius: var(--r-md);
    background: var(--bg);
    border: 1px solid var(--border);
  }
  .stats .k {
    font-size: 10px;
    color: var(--muted);
    text-transform: uppercase;
    letter-spacing: 0.08em;
  }
  .stats .v {
    font-size: 14px;
    color: var(--text);
  }
  .test-btn {
    margin-top: 8px;
    height: 30px;
    font-size: 12px;
  }
  .levels {
    list-style: none;
    margin: 0 0 6px;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    gap: 4px;
  }
  .levels li {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 5px 2px;
    border-radius: 6px;
    background: var(--bg);
    border: 1px solid var(--border);
    font-size: 11px;
  }
  .levels li span {
    color: var(--accent);
    letter-spacing: -1px;
  }
  .profiles {
    display: flex;
    gap: 6px;
    margin-bottom: 8px;
  }
  .profiles select,
  .profiles input {
    flex: 1;
  }
  .mini-btn {
    flex: none;
    height: 28px;
    padding: 0 10px;
    font-size: 11px;
  }
  select.mini {
    width: auto;
    height: 22px;
    margin-left: auto;
    font-size: 11px;
  }
  .wide {
    width: 100%;
  }
  .islands {
    margin-top: 10px;
    padding: 8px;
    border-radius: var(--r-md);
    border: 1px solid rgba(255, 61, 242, 0.45);
    background: rgba(255, 61, 242, 0.06);
  }
  .warn-line {
    display: flex;
    gap: 8px;
    margin: 0 0 6px;
    font-size: 12px;
    line-height: 1.4;
    color: var(--muted);
  }
  .warn-line :global(svg) {
    flex: none;
    margin-top: 1px;
    color: #ff3df2;
  }
  .warn-line b {
    color: var(--text);
  }
  .islands ul {
    list-style: none;
    margin: 0;
    padding: 0;
    max-height: 150px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .islands li button {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 4px 6px;
    border: 0;
    border-radius: 5px;
    background: none;
    color: var(--text);
    font: inherit;
    font-size: 11px;
    text-align: left;
    cursor: pointer;
  }
  .islands li button:hover,
  .islands li button.on {
    background: rgba(255, 61, 242, 0.14);
  }
  .islands li button.on {
    box-shadow: inset 0 0 0 1px rgba(255, 61, 242, 0.6);
  }
  /* One line per island: the height and area shrink with an ellipsis instead of wrapping "mm²". */
  .islands li button span {
    white-space: nowrap;
  }
  .islands li button span.dim2 {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .dim2 {
    flex: 1;
    color: var(--faint);
  }
  .foot {
    padding: 12px;
    border-top: 1px solid var(--neon-soft);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  /* The engine line in the footer, not the support and hollowing notes above. */
  .foot .note {
    margin: 0;
    font-size: 10px;
    color: var(--faint);
    text-align: center;
  }
  .band {
    display: flex;
    align-items: center;
    gap: 4px;
    margin-bottom: 6px;
    font-size: 11px;
    color: var(--muted);
  }
  .band input {
    width: 0;
    flex: 1;
    height: 26px;
    padding: 0 4px;
    border-radius: 5px;
    border: 1px solid var(--border-strong);
    background: var(--bg);
    color: var(--text);
    font: inherit;
    font-size: 12px;
  }
</style>
