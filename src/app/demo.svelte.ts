import * as THREE from 'three'
import { sliceModel as sliceModelFromPanel, openArchive as openZipFromPanel, importDownloads as importModelsFromDownloads, models as modelsState, openFolder as openModelsFolder, openModel as openModelsModel, setModelsOpen } from '../features/models/store.svelte'
import { ACCENTS, applyAccent, applyCustomAccent, theme } from './theme.svelte'
import { exportModel } from '../engine/exporters/exportModel'
import { printCost } from './costs.svelte'
import { commands, search, startTour, ui } from './commands.svelte'
import { isFdmKind, type SliceOverrides } from '../types/slicing'
import { setFavsOnly, setQuery, toggleFav } from '../features/models/store.svelte'
import { browser as browserState } from '../stores/browser.svelte'
import { bar, refreshPrinters, setBarHidden, togglePrinter } from '../features/printers/status.svelte'
import { activeParts, addShape, setTool, setSizeUnit, scaleBy, moveBy, rotateBy, undo, redo, setUniform, setDimension, writeTextOnPart, setPartColor, alignParts, splitToFit, combineParts, cutPart, hollowPart, rebuildPart, simplifyPart, smoothPart, undoEdit, arrangePlate, autoOrient, settleModel, setIsolate, splitIntoParts, checkNow, getViewer, duplicatePart, makeCopies, exportActive, focusMark, openModelFile, repairActive, selectPart, setXForm, ws } from '../features/workspace/store.svelte'
import { addSupports, goStep, removeSupports, type ResinStep, autoPrepare, drainCups, pickOrientation, resetSupports, zoomLayer, dabLayers, undoLayerEdit, clickIsland, deleteIsland, choosePrinter as chooseResinPrinter, sendResin, makeExposureTest, pickIsland, resin, setMode as setSliceMode, setHollow, setSupport, sliceResinModel, showLayer, setSetting as setResinSetting, toggleBoost } from '../features/slicing/resin.svelte'
import { draw as drawPicks, pick, startPick, stopPick, editSupports, automaticSupports, onResinPick, undoPick } from '../features/slicing/resinPick.svelte'
import { chooseGcodeFolder, chooseMachine, clearOverrides, folderLabel, importFrom, installEngine, loadCatalog, openPrinterEditor, restartPlayback, saveGcode, seekPlayback, setPlaySpeed, setPreset, setPreviewLayer, sl, slice, togglePlayback } from '../features/slicing/store.svelte'
import { BED, addModifier, closeModel, plateForSlicing } from '../features/workspace/store.svelte'
import { onSculptSurface, sculpt } from '../features/workspace/sculpt.svelte'
import { addFiles, batch, runBatch, runRecipe } from '../features/slicing/resinRecipes.svelte'
import { paintOverhangs } from '../features/workspace/paint.svelte'
import { addLayerAction, layerActionsOf } from '../features/slicing/store.svelte'
import { buildProject, openProjectBytes } from './project.svelte'
import { openCalibration } from '../features/slicing/calibrate.svelte'
import { COLOR_MODES, openGcodeFile, setColorMode, setOverride } from '../features/slicing/store.svelte'
import { addToQueue, choosePrinter, sendToPrinter } from '../features/slicing/store.svelte'
import { activeSpool, addSpool, dueMaintenance, watchStatus, workshop } from '../features/workshop/workshop.svelte'
import { history as historyState } from '../features/history/history.svelte'
import { setEvery, setTimelapse, tl } from '../features/workshop/timelapse.svelte'
import { setNotify } from '../features/workshop/workshop.svelte'

/** Builds a small printable sample (a torus knot, ~70 mm) as a real binary STL and opens it. */
export async function openSample() {
  // Dev runs can open a real model file instead (BIRDY_DEMO_FILE, an absolute path).
  const file = (window as unknown as { __demoFile?: string }).__demoFile
  if (file) {
    const t0 = performance.now()
    const m = await window.api.models.read(file.replaceAll('\\', '/'))
    await openModelFile(m)
    console.log(`demo file: opened ${m.name} (${(m.size / 1e6).toFixed(2)} MB, ${m.format}) in ${Math.round(performance.now() - t0)} ms error=${ws.error}`)
    await until(() => !!ws.report && !ws.checking, 60_000)
    const r = ws.report
    console.log(`demo file check: verdict=${r?.verdict} tris=${r?.stats.triangles} watertight=${r?.stats.watertight} open=${r?.stats.openEdges} flipped=${r?.stats.flippedEdges} vol=${r?.stats.volumeCm3?.toFixed(2)} overhang=${r?.stats.overhangPct?.toFixed(1)}% issues=${r?.issues.map((i) => `${i.code}:${i.title}`).join(' | ')} after ${Math.round(performance.now() - t0)} ms`)
    return
  }
  const mesh = new THREE.Mesh(new THREE.TorusKnotGeometry(22, 7, 220, 28, 2, 3))
  const data = exportModel(mesh, 'stl')
  mesh.geometry.dispose()
  await openModelFile({ name: 'sample-knot.stl', format: 'stl', size: data.byteLength, data })
}

const until = async (ok: () => boolean, ms = 60_000) => {
  const end = Date.now() + ms
  while (!ok() && Date.now() < end) await new Promise((r) => setTimeout(r, 100))
  return ok()
}

/** A torus knot with holes punched in it, some faces flipped, floating 5 mm above the plate. */
async function openBrokenSample() {
  const g = new THREE.TorusKnotGeometry(22, 7, 220, 28, 2, 3).toNonIndexed()
  const src = g.getAttribute('position').array as Float32Array
  const out: number[] = []
  const tris = src.length / 9
  for (let t = 0; t < tris; t++) {
    if (t % 1500 < 6) continue // holes
    const v = Array.from(src.subarray(t * 9, t * 9 + 9))
    if (t % 997 === 3) v.splice(3, 6, ...v.slice(6, 9), ...v.slice(3, 6)) // flipped face
    out.push(...v)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(out, 3))
  const mesh = new THREE.Mesh(geo)
  const data = exportModel(mesh, 'stl')
  geo.dispose()
  g.dispose()
  await openModelFile({ name: 'broken-knot.stl', format: 'stl', size: data.byteLength, data })
}

/** Screens of the resin editing tools. */
async function showResinEdit(what: string) {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const see = (q: string) => document.querySelector(q)?.scrollIntoView({ block: 'center' })
  resetSupports()
  setHollow('enabled', false)
  setSupport('enabled', true)
  goStep(what === 'batch' || what === 'layers' || what === 'run' ? 'print' : what === 'bands' ? 'setup' : 'supports')
  if (what.startsWith('step-')) {
    setSupport('enabled', false)
    const [, step, how] = what.split('-')
    goStep(step as ResinStep)
    if (how === 'slime' || how === 'hang' || how === 'tree') {
      setSupport('style', how === 'tree' ? 'tree' : 'organic')
      setSupport('pattern', 'slime')
      setSupport('lift', 15)
      await addSupports()
      if (how === 'hang') getViewer()?.turnOver()
      console.log(`resin slime: ${resin.built?.count} error=${resin.error}`)
    }
    if (how === 'explain' || how === 'raft' || how === 'overhang' || how === 'density') {
      // Opens one setting's explainer and points at it, so the 3D view lights up what it changes.
      await addSupports()
      await new Promise((r) => setTimeout(r, 500))
      const name = how === 'raft' ? 'Thickness' : how === 'overhang' ? 'Support below' : how === 'density' ? 'Density' : 'Tip size'
      const label = [...document.querySelectorAll<HTMLLabelElement>('label.field, label.check')].find((l) => l.textContent?.trim().startsWith(name))
      const fold = label?.closest('details')
      if (fold) fold.open = true
      label?.querySelector<HTMLButtonElement>('.ex-i')?.click()
      label?.dispatchEvent(new PointerEvent('pointerenter'))
      label?.scrollIntoView({ block: 'center' })
      console.log(`resin explain: ${name} found=${!!label} cards=${document.querySelectorAll('.ex-i').length}`)
    }
    if (how === 'copies') {
      const fits = makeCopies(4)
      ws.sidebarTab = 'model'
      console.log(`resin copies: parts=${ws.parts.length} fits=${fits}`)
    }
    if (how === 'issues') {
      await new Promise((r) => setTimeout(r, 1500))
      document.querySelector<HTMLButtonElement>('.verdict-hud')?.click()
      console.log(`resin issues: ${document.querySelectorAll('.issues-pop li').length}`)
    }
    if (how === 'boost') {
      toggleBoost('adhesion')
      toggleBoost('support')
      console.log(`resin boosts: ${JSON.stringify(resin.boosts)}`)
    }
    if (how === 'add') {
      await addSupports()
      const built = resin.built?.count
      setSupport('tip', 0.5)
      const after = `${resin.built} outdated=${resin.outdated}`
      await addSupports()
      console.log(`resin add: ${built} changed=${after} again=${resin.built?.count} error=${resin.error}`)
    }
    if (how === 'slice') {
      await addSupports()
      const built = resin.built?.count
      await sliceResinModel()
      console.log(`resin add then slice: built=${built} sliced=${resin.result?.support?.count}`)
    }
    if (how === 'layer') {
      await addSupports()
      await sliceResinModel()
      await new Promise((r) => setTimeout(r, 300))
      showLayer(Math.round((resin.result?.layers ?? 0) * 0.55))
    }
    if (how === 'hand') {
      await addSupports()
      const spot = [...resin.built!.spots.slice(80, 83)]
      removeSupports()
      const s = { ...pick }
      startPick('support')
      pick.supports.push({ x: spot[0]!, y: spot[1]!, z: spot[2]!, k: 1 })
      stopPick()
      await addSupports(true)
      const one = resin.built?.count
      await addSupports()
      const all = resin.built?.count
      removeSupports()
      console.log(`resin hand: was=${s.supports.length} one=${one} all=${all} removed=${resin.built} on=${resin.supports.enabled} placed=${pick.supports.length}`)
    }
    if (how === 'low') {
      await wait(200)
      document.querySelectorAll<HTMLDetailsElement>('.sidebar details').forEach((d) => (d.open = true))
      await wait(200)
      const sc = document.querySelector('.sidebar .scroll')!
      sc.scrollTop = (what.endsWith('2') ? 1 : 0.45) * sc.scrollHeight
    }
    return wait(500)
  }
  if (what === 'web') {
    setSupport('style', 'organic')
    await wait(200)
    document.querySelectorAll('details').forEach((d) => (d.open = true))
    await wait(200)
    ;[...document.querySelectorAll('.field')].find((x) => /Pattern/.test(x.textContent ?? ''))?.scrollIntoView({ block: 'start' })
    return wait(300)
  }
  await sliceResinModel()
  if (what === 'supports') {
    editSupports()
    startPick('paint')
    const c = activeParts()[0]!
    const p = pick.supports[12]!
    onResinPick('down', { part: c, point: new THREE.Vector3(p.x + 4, p.y, p.z), normal: new THREE.Vector3(0, 0, -1), tri: 0 } as never)
    onResinPick('up', null)
    await wait(300)
    ;[...document.querySelectorAll('button')].find((b) => /rub/i.test(b.textContent ?? ''))?.scrollIntoView({ block: 'center' })
  } else if (what === 'sculpt') {
    setTool('sculpt')
    sculpt.radius = 5
    const e = { shiftKey: false } as PointerEvent
    const top = () => {
      const part = activeParts()[0]!
      const ray = new THREE.Raycaster(new THREE.Vector3(x, y, 200), new THREE.Vector3(0, 0, -1))
      ray.layers.enableAll()
      const h = ray.intersectObject(part, true).find((q) => q.face)
      return h && ({ part, point: h.point, normal: h.face!.normal.clone(), tri: 0 } as never)
    }
    let x = 0, y = 0
    const b = new THREE.Box3().setFromObject(activeParts()[0]!)
    let first = true
    for (let i = 0; i < 60; i++) {
      x = b.min.x + (b.max.x - b.min.x) * (0.1 + (i / 60) * 0.8)
      y = b.min.y + (b.max.y - b.min.y) * 0.25
      const h = top()
      if (!h) continue
      onSculptSurface(first ? 'down' : 'move', h, e)
      first = false
    }
    onSculptSurface('up', null, e)
    await wait(500)
  } else if (what === 'layers') {
    zoomLayer(3, 0.5, 0.5)
    document.querySelector<HTMLButtonElement>('[aria-label="Open large"]')?.click()
    await wait(400)
  } else if (what === 'run') {
    const stl = exportActive('stl')! as Uint8Array<ArrayBuffer>
    const dt = new DataTransfer()
    dt.items.add(new File([stl], 'one.stl'))
    dt.items.add(new File([stl], 'two.stl'))
    dt.items.add(new File([new Uint8Array(40)], 'broken.stl'))
    addFiles(dt.files)
    await runBatch()
    console.log(`resin batch: ${JSON.stringify(batch.items)} open=${ws.models.map((m) => m.name)}`)
  } else {
    addFilesDemo()
    document.querySelectorAll('details').forEach((d) => (d.open = true))
    await wait(300)
    if (what === 'batch') see('select[aria-label="Recipe"]')
    else [...document.querySelectorAll('summary, h3, .hud-label')].find((x) => /different settings/i.test(x.textContent ?? ''))?.scrollIntoView({ block: 'start' })
  }
  await wait(300)
}
function addFilesDemo() {
  batch.items.push({ name: 'dragon.stl', state: 'done', note: '812 layers · 24.1 ml', score: 92 }, { name: 'knight.3mf', state: 'waiting', note: '' })
}

/** Resin editing: hand-edited and painted supports, layer edits, drain holes, recipes, sculpting. */
async function resinEditDemo(show?: string) {
  if (show) return showResinEdit(show)
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  resetSupports()
  setHollow('enabled', false)
  setSupport('enabled', true)
  await sliceResinModel()
  const auto = resin.result?.support?.count ?? 0
  editSupports()
  const taken = pick.supports.length
  const v = getViewer()!
  // Move one, take one away, paint some.
  const one = pick.supports[5]!
  const hit = (p: { x: number; y: number; z: number }) => ({ part: activeParts()[0]!, point: new THREE.Vector3(p.x, p.y, p.z), normal: new THREE.Vector3(0, 0, -1), tri: 0 })
  onResinPick('down', hit(one))
  onResinPick('move', hit({ x: one.x + 1, y: one.y, z: one.z }))
  onResinPick('up', null)
  const moved = Math.abs(pick.supports[5]!.x - one.x - 1) < 1e-6
  onResinPick('down', hit(pick.supports[0]!))
  onResinPick('up', null)
  const afterRemove = pick.supports.length
  startPick('rub')
  onResinPick('down', hit(pick.supports[10]!))
  onResinPick('up', null)
  const afterRub = pick.supports.length
  startPick('paint')
  onResinPick('down', hit(pick.supports[12]!))
  onResinPick('up', null)
  const afterPaint = pick.supports.length
  undoPick()
  const undone = pick.supports.length
  await wait(200)
  console.log(`resin edit: auto=${auto} taken=${taken} moved=${moved} remove=${afterRemove} rub=${afterRub} paint=${afterPaint} undo=${undone} near=${v.surfaceNear(one, 3, 1).length}`)
  await sliceResinModel()
  console.log(`resin edit slice: ${resin.error} supports=${resin.result?.support?.count} fixes=${resin.result?.support?.fixes} islands=${resin.result?.islandCount}`)
  stopPick()
  // Layer edits.
  const r = resin.result!
  const area = r.areas[resin.layer]!
  zoomLayer(4, 0.5, 0.5)
  dabLayers([{ x: 0.3, y: 0.5 }, { x: 0.7, y: 0.5 }], 2, true, 3)
  const drawn = r.areas[resin.layer]!
  undoLayerEdit()
  console.log(`resin layers: before=${area.toFixed(1)} drawn=${drawn.toFixed(1)} undone=${resin.result!.areas[resin.layer]!.toFixed(1)} zoom=${resin.layerZoom} out=${clickIsland(0.5, 0.5)} islands=${resin.result!.islandCount}`)
  // Unsupported: islands to take out.
  setSupport('enabled', false)
  automaticSupports()
  await sliceResinModel()
  const n = resin.result!.islandCount
  const out = n ? deleteIsland(0) : 0
  console.log(`resin island: had=${n} took out of ${out} layers, now=${resin.result!.islandCount}`)
  setSupport('enabled', true)
  automaticSupports()
  await sliceResinModel()
  // Hollow, sealed, then drilled; a recipe; bands and a slow lift.
  setHollow('enabled', true)
  setSupport('enabled', false)
  await sliceResinModel()
  const cups = resin.result!.cups.length
  await drainCups()
  console.log(`resin drain: cups=${cups} holes=${resin.vents} now=${resin.result?.cups.length} note=${resin.ventNote}`)
  setHollow('enabled', false)
  batch.recipe = { orient: true, goal: 'balanced', supports: true, supportProfile: '', resin: '', hollow: false }
  await runRecipe()
  console.log(`resin recipe: ${resin.error ?? resin.orient.error} score=${resin.result?.check?.score} supports=${resin.result?.support?.count}`)
  // A sculpt stroke.
  const part = activeParts()[0]!
  const before = ws.stats!.triangles
  const sp = v.surfaceNear({ x: 0, y: 0, z: ws.stats!.size.z / 2 }, 60, 20)[0]!
  const e = { shiftKey: false } as PointerEvent
  setTool('sculpt')
  onSculptSurface('down', { ...hit(sp), part }, e)
  onSculptSurface('move', { ...hit({ x: sp.x + 2, y: sp.y, z: sp.z }), part: activeParts()[0]! }, e)
  onSculptSurface('up', null, e)
  const after = ws.stats!.triangles
  console.log(`sculpt: ${before} -> ${after} triangles, undo=${ws.undoLabel}`)
  undo()
  console.log(`sculpt undone: ${ws.stats!.triangles}`)
  setTool('select')
  await sliceResinModel()
  zoomLayer(3, 0.5, 0.5)
  await wait(300)
  document.querySelector('.sidebar .bar')?.scrollIntoView({ block: 'center' })
}

const measureNow = () => (ws.stats ? `${ws.stats.size.x.toFixed(1)}x${ws.stats.size.y.toFixed(1)}x${ws.stats.size.z.toFixed(1)}` : '?')

/** A post with a shelf and two blocks hanging in the air beside it: resin islands. */
async function openIslandSample() {
  const parts = [
    new THREE.BoxGeometry(8, 8, 30).translate(0, 0, 15),
    new THREE.BoxGeometry(20, 6, 3).translate(10, 0, 31.5),
    new THREE.BoxGeometry(6, 6, 6).translate(-18, 0, 20),
    new THREE.SphereGeometry(4, 32, 16).translate(20, 12, 14),
  ]
  const group = new THREE.Group()
  for (const g of parts) group.add(new THREE.Mesh(g))
  const data = exportModel(group, 'stl')
  for (const g of parts) g.dispose()
  await openModelFile({ name: 'islands-test.stl', format: 'stl', size: data.byteLength, data })
}

const issueList = () => ws.report?.issues.map((i) => i.code).join(',') ?? 'none'

/** Dev hooks used by the `--demo` screenshot runs. */
export function installDemo() {
  window.__demo = async () => {
    const getDemo = (window as unknown as { __demoGet?: string }).__demoGet
    if (getDemo) {
      const [what, ...rest] = getDemo.split('|')
      if (what === 'page') {
        // "Get in Boaty" on a real model page.
        const url = rest.join('|')
        ws.layout = 'browse'
        window.api.tabs.navigate(url)
        await until(() => browserState.tabs.some((t) => t.url.startsWith(url) && !t.loading), 30_000)
        await new Promise((r) => setTimeout(r, 1500))
        const btn = document.querySelector<HTMLButtonElement>('.get')
        console.log(`get: button=${!!btn}`)
        if (!btn) return
        const before = ws.models.length
        btn.click()
        await new Promise((r) => setTimeout(r, 800))
        console.log(`get: note=${document.querySelector('.getnote span')?.textContent} layout=${ws.layout}`)
        await new Promise((r) => setTimeout(r, 6000))
        await new Promise((r) => setTimeout(r, 1500))
        console.log(`get: models=${ws.models.map((m) => m.name).join(',')} notice=${modelsState.notice} url=${browserState.tabs.find((t) => t.id === browserState.activeId)?.url}`)
      } else {
        // Search and favourites in the Models panel.
        ws.layout = 'split'
        setModelsOpen(true)
        await until(() => modelsState.entries.length > 0, 10_000)
        if (what === 'search') {
          setQuery(rest[0] ?? '')
          await new Promise((r) => setTimeout(r, 600))
          await until(() => !modelsState.loading, 10_000)
          console.log(`search "${rest[0]}": ${modelsState.results.map((e) => e.rel).join(', ')}`)
        } else if (what === 'favs') {
          setQuery('gear')
          await new Promise((r) => setTimeout(r, 600))
          for (const e of modelsState.results.slice(0, 2)) toggleFav(e.rel)
          setQuery('')
          setFavsOnly(true)
          await new Promise((r) => setTimeout(r, 600))
          console.log(`favs: stored=${localStorage.getItem('birdy.modelFavs')} shown=${modelsState.results.map((e) => e.name).join(',')}`)
        }
        await until(() => modelsState.results.every((e) => e.kind === 'dir' || !!modelsState.thumbs[e.rel]), 15_000).catch(() => {})
      }
      return
    }
    const uiDemo = (window as unknown as { __demoUi?: string }).__demoUi
    if (uiDemo) {
      // Command palette, shortcuts list and drop-anywhere.
      const [what, arg = ''] = uiDemo.split(':')
      if (what === 'palette') {
        await openSample()
        ws.layout = 'split'
        ui.palette = true
        await new Promise((r) => setTimeout(r, 200))
        const input = document.querySelector<HTMLInputElement>('[aria-label="Search commands"]')!
        input.value = arg
        input.dispatchEvent(new Event('input', { bubbles: true }))
        await new Promise((r) => setTimeout(r, 200))
        const found = search(commands(), arg).slice(0, 5).map((c) => c.title)
        console.log(`palette "${arg}": ${found.join(' | ')}`)
        for (const ms of [0, 1500]) await new Promise((r) => setTimeout(r, ms)).then(() => console.log(`palette dom@${ms}: open=${ui.palette} value=${document.querySelector<HTMLInputElement>('[aria-label="Search commands"]')?.value} rows=${document.querySelectorAll('#pal-list [role=option]').length}`))
        if (arg === 'orient') {
          // Run the top hit with Enter and check that it acted.
          input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
          await new Promise((r) => setTimeout(r, 400))
          console.log(`palette ran: open=${ui.palette} note=${ws.fixNote}`)
        }
      } else if (what === 'tour') {
        await openSample()
        if (!ui.tour) startTour()
        for (let k = 0; k < Number(arg || 0); k++) {
          await new Promise((r) => setTimeout(r, 300))
          document.querySelector<HTMLButtonElement>('.tour .primary')?.click()
        }
        await new Promise((r) => setTimeout(r, 700))
        console.log(`tour: open=${ui.tour} title=${document.querySelector('#tour-title')?.textContent} hole=${!!document.querySelector('.tour .hole')} layout=${ws.layout}`)
      } else if (what === 'shortcuts') {
        ws.layout = 'split'
        window.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true }))
        await new Promise((r) => setTimeout(r, 300))
        console.log(`shortcuts open=${ui.shortcuts}`)
      } else if (what === 'drop') {
        ws.layout = 'browse'
        const box = new THREE.Mesh(new THREE.BoxGeometry(20, 20, 20))
        box.updateMatrixWorld(true)
        const stl = exportModel(box, 'stl')
        const dt = new DataTransfer()
        dt.items.add(new File([stl as Uint8Array<ArrayBuffer>], 'dropped-cube.stl'))
        if (arg !== 'hover') dt.items.add(new File(['hello'], 'notes.txt'))
        window.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true }))
        window.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }))
        await new Promise((r) => setTimeout(r, 300))
        console.log(`drop overlay=${!!document.querySelector('.dropzone')}`)
        if (arg !== 'hover') {
          window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
          await until(() => ws.models.some((m) => m.name === 'dropped-cube.stl'), 10_000)
          await new Promise((r) => setTimeout(r, 400))
          console.log(`dropped: layout=${ws.layout} models=${ws.models.map((m) => m.name).join(',')} overlay=${!!document.querySelector('.dropzone')} error=${ws.error}`)
        }
      }
      return
    }
    const settingsDemo = (window as unknown as { __demoSettings?: string }).__demoSettings
    if (settingsDemo) {
      // Open Settings (as Ctrl+, does) on one section; "about-page" shows the Library's About tab.
      if (settingsDemo === 'about-page') {
        ui.libraryTab = 'about'
        ws.layout = 'library'
      } else {
        ui.settings = true
        await new Promise((r) => setTimeout(r, 200))
        const tab = [...document.querySelectorAll<HTMLButtonElement>('.dlg .tabs button')].find((b) => b.textContent?.trim().toLowerCase().startsWith(settingsDemo))
        if (!tab) throw new Error(`no ${settingsDemo} section`)
        tab.click()
      }
      await new Promise((r) => setTimeout(r, 400))
      const made = document.querySelector('.made')?.textContent?.replace(/\s+/g, ' ').trim()
      const img = document.querySelector<HTMLImageElement>('.made img')
      console.log(`settings ${settingsDemo}: made="${made}" logo=${img?.naturalWidth}x${img?.naturalHeight} paths=${[...document.querySelectorAll('.dlg .path')].map((p) => p.textContent).join(' | ')}`)
      return
    }
    const repairDemo = (window as unknown as { __demoRepair?: string }).__demoRepair
    if (repairDemo) {
      await openBrokenSample()
      ws.layout = 'workspace'
      ws.sidebarTab = 'model'
      await until(() => !!ws.report && !ws.checking)
      // Lift it off the plate too, so the plate fix shows.
      setXForm('pz', (ws.xf?.pz ?? 0) + 5)
      await checkNow()
      const before = ws.report!
      console.log(`repair before: verdict=${before.verdict} issues=${issueList()} open=${before.stats.openEdges} flipped=${before.stats.flippedEdges}`)
      if (repairDemo === 'after') {
        const btn = [...document.querySelectorAll<HTMLButtonElement>('.sidebar button')].find((b) => b.textContent?.includes('Fix automatically'))
        if (!btn) throw new Error('no Fix automatically button')
        btn.click()
        await until(() => !ws.repairing)
        await new Promise((r) => setTimeout(r, 200))
        await checkNow()
        const r = ws.report!
        console.log(`repair after: verdict=${r.verdict} issues=${issueList()} watertight=${r.stats.watertight} volume=${r.stats.volumeCm3?.toFixed(2)} note=${ws.fixNote}`)
      } else if (repairDemo.startsWith('show:')) {
        // Press Show on one issue: highlight just that problem and zoom to it.
        const issue = before.issues.find((i) => i.code === repairDemo.slice(5))
        if (!issue?.mark) throw new Error(`no locatable ${repairDemo.slice(5)} issue`)
        focusMark(issue.mark)
        console.log(`repair show: ${issue.code} -> ${ws.markFocus}`)
      } else if (repairDemo === 'direct') {
        await repairActive()
        await checkNow()
        console.log(`repair direct: ${issueList()} note=${ws.fixNote}`)
      } else if (repairDemo === 'ignore') {
        // Press Ignore on every issue but the first, then on the first, then Show again.
        const click = (label: string, nth = 0) => {
          const btn = [...document.querySelectorAll<HTMLButtonElement>('.sidebar button')].filter((b) => b.textContent?.trim() === label)[nth]
          if (!btn) throw new Error(`no ${label} button`)
          btn.click()
        }
        const tick = () => new Promise((r) => setTimeout(r, 100))
        while (ws.report!.issues.length > 1) {
          click('Ignore', 1)
          await tick()
        }
        console.log(`ignore some: verdict=${ws.report!.verdict} issues=${issueList()} ignored=${ws.ignoredIssues.map((i) => i.code).join(',')}`)
        click('Ignore')
        await tick()
        await checkNow()
        const hint = document.querySelector('.sidebar .hint.ignored')?.textContent?.trim()
        console.log(`ignore all: verdict=${ws.report!.verdict} issues=${issueList()} hud=${document.querySelector('.verdict-hud')?.textContent?.trim()} hint=${hint}`)
        await new Promise((r) => setTimeout(r, 300))
      }
      return
    }
    const barPort = Number((window as unknown as { __demoBar?: string }).__demoBar)
    if (barPort) {
      // Live status from the local mock printers (tests/mock-printers.mjs).
      await openSample()
      ws.layout = 'workspace'
      const api = window.api.printers
      for (const p of await api.list()) await api.remove(p.id)
      await api.save({ name: 'Prusa MK4', kind: 'prusalink', url: `http://127.0.0.1:${barPort + 2}/`, username: 'maker', secret: 'prusa-test-pass' })
      await api.save({ name: 'Voron 2.4', kind: 'moonraker', url: `http://127.0.0.1:${barPort + 1}`, secret: 'moon-test-key' })
      const list = await api.save({ name: 'Ender 3 (OctoPi)', kind: 'octoprint', url: `127.0.0.1:${barPort}`, secret: 'octo-test-key' })
      await api.save({ name: 'Garage printer', kind: 'octoprint', url: `127.0.0.1:${barPort + 9}`, secret: 'x' })
      setBarHidden(false)
      refreshPrinters()
      await until(() => Object.keys(bar.status).length >= 4, 15_000)
      const octo = list.find((p) => p.kind === 'octoprint')!
      togglePrinter(octo.id)
      await until(() => !!bar.snapshots[octo.id], 15_000)
      for (const [id, s] of Object.entries(bar.status)) console.log(`bar ${bar.printers.find((p) => p.id === id)?.name}: ${s.state} ${s.detail} p=${s.progress} left=${s.remaining} noz=${s.hotend}/${s.hotendTarget} bed=${s.bed} cam=${s.camera}`)
      console.log(`bar snapshot bytes=${bar.snapshots[octo.id]?.length}`)
      return
    }
    if ((window as unknown as { __demoHistory?: boolean }).__demoHistory) {
      await openSample()
      ws.layout = 'workspace'
      ws.sidebarTab = 'slice'
      setSliceMode('resin')
      chooseResinPrinter('saturn4ultra')
      await sliceResinModel()
      const r = resin.result!
      const sc = document.querySelector('.sidebar .scroll')
      if (sc) sc.scrollTop = sc.scrollHeight
      await new Promise((res) => setTimeout(res, 300))
      const shot = getViewer()?.snapshot(160) ?? undefined
      const api = window.api.history
      for (const e of await api.list()) await api.remove(e.id)
      const base = { kind: 'resin' as const, printer: r.printer.name, seconds: r.printSeconds, grams: r.weightG, ml: r.volumeMm3 / 1000, thumbnail: shot }
      const a = await api.add({ ...base, name: 'sample-knot.stl', how: 'saved', path: 'C:\nowhere\sample-knot.goo', cost: printCost('resin', r.volumeMm3 / 1000, r.printSeconds)?.total ?? null, settings: '0.05 mm layers · 2.5 s / 30 s × 5' })
      const b = await api.add({ kind: 'fdm', name: 'bracket.stl', how: 'sent', printer: 'Voron 2.4 (Klipper)', seconds: 5400, grams: 38.2, ml: null, cost: printCost('fdm', 38.2, 5400)?.total ?? null, settings: '0.2 mm layers · 20% infill · Generic PLA' })
      await api.add({ kind: 'fdm', name: 'cable-clip.3mf', how: 'usb', printer: 'Ender 3 (USB)', seconds: 1260, grams: 6.1, ml: null, cost: printCost('fdm', 6.1, 1260)?.total ?? null, settings: '0.28 mm layers · Generic PETG' })
      await api.update(a.id, { outcome: 'ok', note: 'Crisp details, supports came off clean.' })
      await api.update(b.id, { outcome: 'failed', note: 'Warped at the corners; try a brim.' })
      await new Promise((res) => setTimeout(res, 200))
      console.log(`history: ${(await api.list()).length} entries, revealMissing=${!(await api.reveal(a.id))}`)
      if ((window as unknown as { __demoHistory?: string }).__demoHistory === 'library') {
        ws.layout = 'library'
        await new Promise((res) => setTimeout(res, 300))
        ;[...document.querySelectorAll<HTMLButtonElement>('[role=tab]')].find((t) => t.textContent?.includes('Print history'))?.click()
      }
      return
    }
    const explorerDemo = (window as unknown as { __demoExplorer?: string }).__demoExplorer
    if (explorerDemo) {
      // Browse a folder outside the Models folder, then send a model from it to the slicer.
      const [dir, action] = explorerDemo.split('|')
      setModelsOpen(true)
      const places = await window.api.models.places()
      console.log(`explorer places: ${places.map((p) => `${p.name}=${p.rel}`).join(', ')}`)
      openModelsFolder(dir!)
      await until(() => !modelsState.loading && modelsState.entries.length > 0)
      console.log(`explorer list: ${modelsState.entries.map((e) => `${e.kind}:${e.name}`).join(', ')}`)
      const model = modelsState.entries.find((e) => e.kind === 'model')!
      if (action === 'slice') {
        await sliceModelFromPanel(model.rel)
        console.log(`explorer slice: layout=${ws.layout} tab=${ws.sidebarTab} parts=${ws.parts.length} name=${ws.parts[0]?.name}`)
      } else if (action === 'zip') {
        const zip = modelsState.entries.find((e) => e.kind === 'archive')!
        await openZipFromPanel(zip.rel)
        await new Promise((r) => setTimeout(r, 1500))
        console.log(`explorer zip: cwd=${modelsState.cwd} notice=${modelsState.notice} parts=${ws.parts.length}`)
      } else if (action === 'delete') {
        const before = modelsState.entries.map((e) => e.name).join(',')
        const del = [...document.querySelectorAll<HTMLButtonElement>('.del')]
        console.log(`explorer delete buttons: ${del.length}`)
        ;[...document.querySelectorAll<HTMLButtonElement>('.del')].find((b) => b.getAttribute('aria-label') === `Delete ${model.name}`)!.click()
        await new Promise((r) => setTimeout(r, 1500))
        console.log(`explorer delete: before=${before} after=${modelsState.entries.map((e) => e.name).join(',')} notice=${modelsState.notice}`)
        ;(document.querySelector('.tile') as HTMLElement | null)?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      } else {
        await new Promise((r) => setTimeout(r, 800))
      }
      return
    }
    const editDemo = (window as unknown as { __demoEdit?: string }).__demoEdit
    if (editDemo === 'orient') {
      // An "L" raised on a lone 30 mm box: seen from above (top) or the front, most of an L's area is low and left.
      const { runCsg } = await import('../engine/geometry/runCsg')
      const box = () => new Float32Array(new THREE.BoxGeometry(30, 30, 30).translate(0, 0, 15).toNonIndexed().getAttribute('position').array)
      for (const place of ['top', 'front'] as const) {
        const [out] = await runCsg({ op: 'text', solid: box(), options: { text: 'L', font: 'Arial', bold: true, size: 12, depth: 2, place, mode: 'emboss' } })
        // Area-weighted centre of the faces that stick out of the box, in the face's own right/up axes.
        let a = 0, sx = 0, sy = 0, lo = [Infinity, Infinity], hi = [-Infinity, -Infinity]
        for (let o = 0; o < out!.length; o += 9) {
          const pts = [0, 3, 6].map((k) => [out![o + k]!, out![o + k + 1]!, out![o + k + 2]!])
          const out1 = pts.every((p) => (place === 'top' ? p[2]! > 30.5 : p[1]! < -15.5))
          if (!out1) continue
          const r = pts.map((p) => [p[0]!, place === 'top' ? p[1]! : p[2]!])
          const ar = Math.abs((r[1]![0]! - r[0]![0]!) * (r[2]![1]! - r[0]![1]!) - (r[2]![0]! - r[0]![0]!) * (r[1]![1]! - r[0]![1]!)) / 2
          a += ar
          for (const q of r) {
            sx += (q[0]! * ar) / 3
            sy += (q[1]! * ar) / 3
            lo = [Math.min(lo[0]!, q[0]!), Math.min(lo[1]!, q[1]!)]
            hi = [Math.max(hi[0]!, q[0]!), Math.max(hi[1]!, q[1]!)]
          }
        }
        const cx = sx / a, cy = sy / a, mx = (lo[0]! + hi[0]!) / 2, my = (lo[1]! + hi[1]!) / 2
        console.log(`orient ${place}: centroid ${cx.toFixed(2)},${cy.toFixed(2)} box-mid ${mx.toFixed(2)},${my.toFixed(2)} size ${(hi[0]! - lo[0]!).toFixed(1)}x${(hi[1]! - lo[1]!).toFixed(1)} → ${cx < mx && cy < my ? 'reads correctly' : 'WRONG WAY'}`)
      }
      return
    }
    if (editDemo) {
      // A box and a sphere overlapping, as two parts, then one geometry edit.
      const group = new THREE.Group()
      if (editDemo.startsWith('fit')) group.add(new THREE.Mesh(new THREE.TorusKnotGeometry(110, 32, 200, 24).translate(0, 0, 150)))
      else {
        group.add(new THREE.Mesh(new THREE.BoxGeometry(30, 30, 30).translate(0, 0, 15)))
        group.add(new THREE.Mesh(new THREE.SphereGeometry(14, 48, 32).translate(15, 0, 30)))
      }
      const data = exportModel(group, '3mf')
      await openModelFile({ name: 'edit-test.3mf', format: '3mf', size: data.byteLength, data })
      ws.layout = 'workspace'
      ws.sidebarTab = 'transform'
      await until(() => !!ws.report && !ws.checking)
      const say = (what: string) => console.log(`edit ${what}: parts=${ws.parts.length} tris=${ws.parts.map((p) => p.triangles).join('+')} verdict=${ws.report?.verdict} issues=${ws.report?.issues.map((i) => i.code).join(',')} note=${ws.fixNote} error=${ws.error}`)
      say('start')
      if (editDemo === 'units-delete') {
        const tick = (ms = 150) => new Promise((r) => setTimeout(r, ms))
        selectPart(0)
        // Scale panel: switch to inches and type 2 into X, as a user would.
        setTool('select')
        setTool('scale')
        await tick()
        document.querySelector<HTMLButtonElement>('.opts .unit:nth-child(3)')!.click()
        await tick()
        const x = document.querySelector<HTMLInputElement>('.opts input[aria-label="x size in in"]')!
        x.value = '2'
        x.dispatchEvent(new Event('change', { bubbles: true }))
        await tick()
        console.log(`units: unit=${ws.sizeUnit} x=${ws.stats?.size.x.toFixed(3)}mm (${(ws.stats!.size.x / 25.4).toFixed(3)} in) shown=${x.value} sidebar=${document.querySelector('.sidebar .units .unit.on')?.textContent}`)
        // Transform tab: 5 cm on Y.
        document.querySelector<HTMLButtonElement>('.sidebar .units .unit:nth-child(2)')!.click()
        await tick()
        console.log(`units: unit=${ws.sizeUnit} scale-panel=${document.querySelector('.opts .unit.on')?.textContent}`)
        // Delete key on the selected (second) model, then Ctrl+Z, then Delete on the last one.
        selectPart(1)
        document.querySelector<HTMLElement>('.canvas')!.focus()
        const press = (key: string, ctrl = false) => document.querySelector<HTMLElement>('.canvas')!.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: ctrl, bubbles: true }))
        press('Delete')
        await tick()
        console.log(`delete: parts=${ws.parts.length} notice=${ws.notice?.text}`)
        press('z', true)
        await tick()
        console.log(`undo: parts=${ws.parts.length}`)
        selectPart(1)
        document.querySelector<HTMLButtonElement>('.toolrail button[aria-label="Remove selected model"]')!.click()
        await tick()
        press('Delete')
        await tick()
        console.log(`last: parts=${ws.parts.length} notice=${ws.notice?.text} trashDisabled=${document.querySelector<HTMLButtonElement>('.toolrail button[aria-label="Remove selected model"]')!.disabled}`)
        setSizeUnit('mm')
        return
      }
      const t0 = performance.now()
      if (editDemo === 'merge') await combineParts('union')
      if (editDemo === 'subtract') { selectPart(1); await combineParts('difference') }
      if (editDemo === 'overlap') { selectPart(1); await combineParts('intersect') }
      if (editDemo === 'cut') { selectPart(0); await cutPart('z', 12, 'both') }
      if (editDemo === 'simplify') { await combineParts('union'); await simplifyPart(0.25) }
      if (editDemo === 'smooth') { await combineParts('union'); await smoothPart(10) }
      if (editDemo === 'rebuild') { selectPart(0); await rebuildPart(0.5) }
      if (editDemo === 'fit') await splitToFit({ mode: 'smart', joiner: 'pegs', diameter: 5, clearance: 0.2 })
      if (editDemo === 'fit-palette') {
        // Same split, started the way a user would: Ctrl+K, type, Enter.
        ui.palette = true
        await new Promise((r) => setTimeout(r, 200))
        const input = document.querySelector<HTMLInputElement>('[aria-label="Search commands"]')!
        input.value = 'split to fit'
        input.dispatchEvent(new Event('input', { bubbles: true }))
        await new Promise((r) => setTimeout(r, 200))
        console.log(`edit palette top: ${search(commands(), 'split to fit')[0]?.id}`)
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
        await new Promise((r) => setTimeout(r, 400))
        console.log(`edit palette ran: open=${ui.palette} working=${ws.working}`)
      }
      if (editDemo === 'xform') {
        // Resize, move and turn, then step back and forward through them.
        const where = (t: string) => console.log(`xform ${t}: size=${['x', 'y', 'z'].map((k) => ws.stats?.size[k as 'x'].toFixed(1)).join('x')} pos=${ws.xf?.px.toFixed(1)},${ws.xf?.py.toFixed(1)} rz=${ws.xf?.rz.toFixed(0)} undo=${ws.undoLabel} redo=${ws.redoLabel}`)
        selectPart(0)
        where('start')
        scaleBy(200)
        where('scaled 200%')
        await new Promise((r) => setTimeout(r, 1300))
        moveBy(25, 0, 0)
        where('moved +25 X')
        await new Promise((r) => setTimeout(r, 1300))
        rotateBy('z', 90)
        where('turned 90')
        undo()
        where('undo 1')
        undo()
        where('undo 2')
        undo()
        where('undo 3')
        redo()
        where('redo 1')
        setUniform(false)
        setDimension('x', 50, ws.uniform)
        where('free X=50')
        setUniform(true)
        ws.tool = 'scale'
      }
      if (editDemo === 'fit-grid') await splitToFit({ mode: 'grid', joiner: 'dowels', diameter: 5, clearance: 0.2 })
      if (editDemo === 'shapes') for (const k of ['box', 'cylinder', 'sphere', 'cone', 'pyramid', 'torus', 'tube'] as const) await addShape(k, 20)
      if (editDemo === 'text-top') { selectPart(0); await writeTextOnPart({ text: 'BIRDY', font: 'Arial', bold: true, size: 6, depth: 1.5, place: 'top', mode: 'emboss' }) }
      if (editDemo === 'text-front') { selectPart(0); await writeTextOnPart({ text: 'Hi', font: 'Impact', bold: false, size: 12, depth: 1.5, place: 'front', mode: 'emboss' }) }
      if (editDemo === 'engrave') { selectPart(0); await writeTextOnPart({ text: 'A1', font: 'Arial', bold: true, size: 14, depth: 2, place: 'top', mode: 'engrave' }) }
      if (editDemo === 'text-part') { selectPart(0); await writeTextOnPart({ text: 'Boaty\nlabel', font: 'Segoe UI', bold: true, size: 8, depth: 2, place: 'top', mode: 'separate' }) }
      if (editDemo === 'color') { selectPart(1); setPartColor('#e53935'); selectPart(0); setPartColor('#1e88e5'); console.log(`edit colours: ${ws.parts.map((p) => p.color).join(',')}`) }
      if (editDemo === 'align') { selectPart(0); alignParts('x', 'min'); alignParts('z', 'min') }
      if (editDemo === 'history') { await combineParts('union'); await simplifyPart(0.1); await repairActive(); undoEdit() }
      if (editDemo === 'hollow') { await combineParts('union'); await hollowPart(2) }
      await until(() => !ws.working)
      await new Promise((r) => setTimeout(r, 1200))
      await until(() => !!ws.report && !ws.checking)
      say(`${editDemo} (${Math.round(performance.now() - t0)} ms)`)
      const look = (window as unknown as { __demoLook?: string }).__demoLook
      if (look) getViewer()?.view(look as never)
      if (ws.history.length) console.log(`edit history: ${ws.history.map((h) => h.label).join(' > ')}`)
      if (editDemo === 'undo') { await combineParts('union'); undoEdit(); await until(() => !!ws.report && !ws.checking); say('undo') }
      await new Promise((r) => setTimeout(r, 500))
      if (editDemo === 'color' || editDemo === 'align') {
        ws.sidebarTab = 'model'
        await new Promise((r) => setTimeout(r, 300))
        document.querySelector('.plate .colors')?.scrollIntoView({ block: 'center' })
      } else document.querySelector('.modify')?.scrollIntoView({ block: 'end' })
      return
    }
    const healthDemo = (window as unknown as { __demoHealth?: string }).__demoHealth
    if (healthDemo) {
      // A block with a 0.5 mm fin (thin wall), and a second block with a corner folded through it.
      const fin = new THREE.Mesh(new THREE.BoxGeometry(40, 0.5, 20).translate(0, 0, 10))
      const fold = new THREE.BoxGeometry(20, 20, 20).translate(40, 0, 10).toNonIndexed()
      const pos = fold.getAttribute('position') as THREE.BufferAttribute
      for (let i = 0; i < pos.count; i++) if (pos.getX(i) > 49 && pos.getY(i) > 9 && pos.getZ(i) > 19) pos.setZ(i, -6)
      const group = new THREE.Group()
      group.add(fin, new THREE.Mesh(new THREE.BoxGeometry(20, 20, 6).translate(0, -10, 3)), new THREE.Mesh(fold))
      const data = exportModel(group, 'stl')
      await openModelFile({ name: 'health-test.stl', format: 'stl', size: data.byteLength, data })
      ws.layout = 'workspace'
      ws.sidebarTab = 'model'
      await until(() => !!ws.report && !ws.checking)
      const st = ws.report!.stats
      console.log(`health: verdict=${ws.report!.verdict} issues=${ws.report!.issues.map((i) => i.code).join(',')} vertices=${st.vertices} intersecting=${st.intersecting} overlap=${st.overlappingParts} thin=${st.thinPct?.toFixed(1)} thinnest=${st.thinnest}`)
      if (healthDemo === 'split') {
        splitIntoParts()
        await until(() => !!ws.report && !ws.checking)
        console.log(`health split: parts=${ws.parts.length} names=${ws.parts.map((p) => p.name).join(' | ')} note=${ws.fixNote}`)
        selectPart(1)
        setIsolate(true)
        ws.sidebarTab = 'model'
      }
      if (healthDemo === 'thin' || healthDemo === 'intersect') {
        const issue = ws.report!.issues.find((i) => i.code === healthDemo)
        if (issue?.mark) focusMark(issue.mark)
      }
      await new Promise((r) => setTimeout(r, 400))
      const stats = document.querySelector('.checkstats')
      stats?.scrollIntoView({ block: 'end' })
      return
    }
    if ((window as unknown as { __demoFormats?: boolean }).__demoFormats) {
      // 3MF round trip of a two-part plate, then a small VRML file.
      await openSample()
      duplicatePart(1)
      await new Promise((r) => setTimeout(r, 100))
      const data = exportActive('3mf')!
      console.log(`formats 3mf bytes: ${data.byteLength}`)
      await openModelFile({ name: 'roundtrip.3mf', format: '3mf', size: data.byteLength, data })
      console.log(`formats 3mf reopened: models=${ws.models.length} parts=${ws.parts.length} tris=${ws.report?.stats.triangles ?? '?'}`)
      await until(() => !!ws.report && !ws.checking)
      console.log(`formats 3mf check: watertight=${ws.report?.stats.watertight} components=${ws.report?.stats.components} tris=${ws.report?.stats.triangles}`)
      const wrl = `#VRML V2.0 utf8
DirectionalLight { direction 0 -1 0 }
Background { skyColor [ 0 0 1 ] }
Shape {
  appearance Appearance { material Material { diffuseColor 0.9 0.4 0.1 } }
  geometry IndexedFaceSet {
    coord Coordinate { point [ 0 0 0, 20 0 0, 20 10 0, 0 10 0, 0 0 30, 20 0 30, 20 10 30, 0 10 30 ] }
    coordIndex [ 0 3 2 1 -1, 4 5 6 7 -1, 0 1 5 4 -1, 1 2 6 5 -1, 2 3 7 6 -1, 3 0 4 7 -1 ]
  }
}`
      const bytes = new TextEncoder().encode(wrl)
      await openModelFile({ name: 'block.wrl', format: 'wrl', size: bytes.byteLength, data: bytes })
      await until(() => !!ws.report && !ws.checking)
      console.log(`formats wrl: error=${ws.error} watertight=${ws.report?.stats.watertight} tris=${ws.report?.stats.triangles} size=${JSON.stringify(ws.report?.stats.size)}`)
      ws.layout = 'workspace'
      return
    }
    if ((window as unknown as { __demoSettle?: boolean }).__demoSettle) {
      // A tall block leaning well past its edge, floating above the plate: Settle should tip it onto its side.
      const block = new THREE.Mesh(new THREE.BoxGeometry(14, 20, 50))
      block.rotation.set(0.6, 0.25, 0.2)
      block.position.z = 40
      block.updateMatrixWorld(true)
      const data = exportModel(block, 'stl')
      await openModelFile({ name: 'leaning-block.stl', format: 'stl', size: data.byteLength, data })
      ws.layout = 'workspace'
      ws.sidebarTab = 'transform'
      await until(() => !!ws.report && !ws.checking)
      const size = () => {
        // Bounds of the model as it would be saved (binary STL as exported).
        const stl = exportActive('stl')!
        const view = new DataView(stl.buffer, stl.byteOffset, stl.byteLength)
        const b = new THREE.Box3()
        const pt = new THREE.Vector3()
        for (let t = 0; t < view.getUint32(80, true); t++)
          for (let k = 0; k < 3; k++) b.expandByPoint(pt.set(view.getFloat32(84 + t * 50 + 12 + k * 12, true), view.getFloat32(84 + t * 50 + 16 + k * 12, true), view.getFloat32(84 + t * 50 + 20 + k * 12, true)))
        const v = b.getSize(new THREE.Vector3())
        return `${v.x.toFixed(1)} x ${v.y.toFixed(1)} x ${v.z.toFixed(1)} min z ${b.min.z.toFixed(3)}`
      }
      console.log(`settle before: ${size()}`)
      settleModel()
      await new Promise((r) => setTimeout(r, 100))
      console.log(`settle after: ${size()} | ${ws.fixNote}`)
      settleModel()
      console.log(`settle again: ${size()} | ${ws.fixNote}`)
      return
    }
    if ((window as unknown as { __demoOrient?: boolean }).__demoOrient) {
      // A bracket printed the hard way: an L standing on its thin edge, tipped over.
      const parts = [new THREE.BoxGeometry(40, 20, 4).translate(0, 0, 18), new THREE.BoxGeometry(4, 20, 30).translate(-18, 0, 5)]
      const group = new THREE.Group()
      for (const g of parts) group.add(new THREE.Mesh(g))
      group.rotation.set(0.4, 0.2, 0.3)
      group.updateMatrixWorld(true)
      const data = exportModel(group, 'stl')
      if ((window as unknown as { __demoFile?: string }).__demoFile) await openSample()
      else await openModelFile({ name: 'bracket.stl', format: 'stl', size: data.byteLength, data })
      ws.layout = 'workspace'
      ws.sidebarTab = 'transform'
      await until(() => !!ws.report && !ws.checking)
      const before = ws.report?.stats.overhangPct ?? 0
      autoOrient()
      await new Promise((r) => setTimeout(r, 100))
      await checkNow()
      console.log(`orient: overhang ${before.toFixed(1)}% -> ${ws.report?.stats.overhangPct.toFixed(1)}% note=${ws.fixNote}`)
      return
    }
    const plateDemo = (window as unknown as { __demoPlate?: string }).__demoPlate
    if (plateDemo) {
      await openSample()
      ws.layout = 'workspace'
      ws.sidebarTab = 'model'
      duplicatePart(2)
      const fits = arrangePlate()
      selectPart(1)
      await until(() => !!ws.report && !ws.checking)
      await checkNow()
      const stl = exportActive('stl')
      console.log(`plate: parts=${ws.parts.length} sel=${ws.selPart} fits=${fits} verdict=${ws.report?.verdict} issues=${issueList()} stlTris=${stl ? (stl.byteLength - 84) / 50 : 0}`)
      if (plateDemo === 'repair') {
        await repairActive()
        console.log(`plate repair: parts=${ws.parts.length} note=${ws.fixNote}`)
      }
      return
    }
    const resinDemo = (window as unknown as { __demoResin?: string }).__demoResin
    if ((resinDemo?.endsWith(':islands') || resinDemo?.endsWith(':supports')) && !(window as unknown as { __demoFile?: string }).__demoFile) await openIslandSample()
    else await openSample()
    ws.layout = 'split'
    if (resinDemo) {
      ws.layout = 'workspace'
      ws.sidebarTab = 'slice'
      setSliceMode('resin')
      chooseResinPrinter(resinDemo.split(':')[0]!)
      const t0 = performance.now()
      if (resinDemo.includes(':edit')) {
        await resinEditDemo(resinDemo.split(':edit:')[1])
        return
      }
      if (resinDemo.includes(':auto')) {
        // "<printer>:auto:<JSON support settings>": the one-click button, with these settings.
        resetSupports()
        const set = resinDemo.split(':auto:')[1]
        for (const [k, v] of Object.entries(set ? (JSON.parse(set) as object) : {})) setSupport(k as never, v as never)
        setHollow('enabled', false)
        await autoPrepare()
        console.log(`resin auto supports: built=${resin.built?.count} fixes=${resin.built?.fixes} error=${resin.error}`)
        await sliceResinModel()
        goStep('print')
        const a = resin.result
        console.log(`resin auto: error=${resin.error ?? resin.orient.error} picked=${resin.orient.picked} of ${resin.orient.choices.length} before=${JSON.stringify(resin.orient.now && { o: Math.round(resin.orient.now.overhang), s: resin.orient.now.starts, p: Math.round(resin.orient.now.peak), h: Math.round(resin.orient.now.height) })} best=${JSON.stringify(resin.orient.choices.slice(0, 1).map((c) => ({ o: Math.round(c.overhang), s: c.starts, p: Math.round(c.peak), h: Math.round(c.height), fits: c.fits })))}`)
        console.log(`resin auto result: ${JSON.stringify({ support: a?.support && { count: a.support.count, onModel: a.support.onModel, missed: a.support.missed }, islands: a?.islandCount, where: a?.islands.slice(0, 3), cups: a?.cups.length, ml: a && +(a.volumeMm3 / 1000).toFixed(1), score: a?.check?.score, findings: a?.check?.findings.map((f) => f.text) })} in ${Math.round(performance.now() - t0)} ms`)
        pickOrientation(-1)
        const undone = measureNow()
        pickOrientation(0)
        getViewer()?.fit()
        console.log(`resin orient back=${undone} again=${measureNow()}`)
        await sliceResinModel()
        await new Promise((res) => setTimeout(res, 400))
        document.querySelector(resinDemo.includes('"raftType"') ? '.sidebar select[aria-label="Support set-up"]' : '.score')?.scrollIntoView({ block: 'start' })
        return
      }
      setSupport('enabled', resinDemo.endsWith(':supports') || resinDemo.endsWith(':hollow'))
      setHollow('enabled', resinDemo.endsWith(':hollow') || resinDemo.endsWith(':manual'))
      if (resinDemo.endsWith(':manual')) {
        // Hand-placed supports and a drain hole, with XY compensation and blur.
        setResinSetting('xyComp', 0.05)
        setResinSetting('blur', 1)
        startPick('support')
        pick.supports.push({ x: 0, y: 0, z: 4 }, { x: 5, y: 5, z: 6 })
        startPick('drain')
        pick.drains.push({ x: 0, y: 0, z: 10 })
        drawPicks()
        stopPick()
      }
      if (resinDemo.endsWith(':test')) await makeExposureTest()
      else await sliceResinModel()
      const r = resin.result
      await new Promise((r) => setTimeout(r, 300))
      const sc = document.querySelector('.sidebar .scroll')
      if (sc) sc.scrollTop = sc.scrollHeight
      if (resin.result?.islands.length) {
        pickIsland(0)
        await new Promise((r) => setTimeout(r, 400))
        const list = document.querySelector('.islands')
        list?.scrollIntoView({ block: 'center' })
      }
      if (r?.support || r?.hollow) console.log(`resin extras: ${JSON.stringify({ support: r.support, hollow: r.hollow, islands: r.islandCount })}`)
      console.log(`resin: ${resin.error ?? `${r?.layers} layers ${((r?.bytes ?? 0) / 1e6).toFixed(1)}MB ${((r?.volumeMm3 ?? 0) / 1000).toFixed(1)}ml ${Math.round(r?.printSeconds ?? 0)}s in ${Math.round(performance.now() - t0)}ms`}`)
      if (resinDemo.endsWith(':send')) {
        // Wi-Fi send to the local mock Elegoo printer (tests/mock-elegoo.mjs).
        const api = window.api.printers
        for (const p of await api.list()) await api.remove(p.id)
        const nobody = (await api.save({ name: 'Wrong address', kind: 'elegoo', url: '127.0.0.2' })).find((p) => p.name === 'Wrong address')!
        console.log(`sdcp test wrong: ${JSON.stringify(await api.test(nobody.id))}`)
        await api.remove(nobody.id)
        const list = await api.save({ name: 'Saturn 4 Ultra', kind: 'elegoo', url: '127.0.0.1' })
        sl.printers = list
        const p = list[0]!
        console.log(`sdcp test: ${JSON.stringify(await api.test(p.id))}`)
        console.log(`sdcp not offered for G-code: ${!sl.printers.filter((x) => isFdmKind(x.kind)).length}`)
        resin.startPrint = true
        await sendResin(p.id, p.name)
        console.log(`sdcp send: ${JSON.stringify(resin.sendResult)}`)
        setBarHidden(false)
        refreshPrinters()
        await until(() => bar.status[p.id]?.state === 'printing', 10_000)
        togglePrinter(p.id)
        console.log(`sdcp status: ${JSON.stringify(bar.status[p.id])}`)
        await new Promise((res) => setTimeout(res, 600))
        const sc2 = document.querySelector('.sidebar .scroll')
        if (sc2) sc2.scrollTop = sc2.scrollHeight
      }
      return
    }
    const sliceDemo = new URLSearchParams(location.search).get('demo') ?? (window as unknown as { __demoSlice?: string }).__demoSlice
    if (!sliceDemo) return
    // A resin run before this one leaves the panel in resin mode (it is remembered).
    setSliceMode('fdm')
    ws.layout = 'workspace'
    ws.sidebarTab = 'slice'
    if (!(await until(() => !!sl.engine, 10_000))) throw new Error('no engine state')
    if (!sl.engine?.source && (window as unknown as { __demoInstall?: boolean }).__demoInstall) await installEngine()
    if (!sl.engine?.source) throw new Error(sl.error ?? 'no engine')
    if (!sl.catalog) await loadCatalog()
    if (!sl.catalog) throw new Error(sl.catalogError ?? 'no catalog')
    if (sliceDemo.startsWith('import:')) {
      await importFrom(sliceDemo.slice(7) as 'orca' | 'bambu' | 'prusa' | 'cura')
      console.log(`import: ${JSON.stringify($state.snapshot(sl.settings))} notes=${sl.importNotes.join(' | ')} error=${sl.error}`)
    } else if (sliceDemo.startsWith('bed:')) {
      // The plate follows the printer: switch through a few and read the build volume each time.
      for (const name of sliceDemo.slice(4).split('|')) {
        const before = `${BED.x}x${BED.y}x${BED.z}`
        chooseMachine(name)
        await until(() => `${BED.x}x${BED.y}x${BED.z}` !== before, 60_000)
        console.log(`bed ${name}: ${BED.x} x ${BED.y} x ${BED.z} (process ${sl.settings.process}, filament ${sl.settings.filament})`)
        await new Promise((r) => setTimeout(r, 300))
      }
    } else if (sliceDemo === 'custom' || sliceDemo === 'custom-edit') {
      // Add a printer through the editor, the way a person would.
      const setIn = (el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null | undefined, v: string) => {
        if (!el) throw new Error('field missing')
        el.value = v
        el.dispatchEvent(new Event(el instanceof HTMLInputElement && el.type === 'text' ? 'input' : 'change', { bubbles: true }))
        el.dispatchEvent(new Event('change', { bubbles: true }))
      }
      const fieldByLabel = (label: string) =>
        [...document.querySelectorAll<HTMLLabelElement>('.dlg label')].find((l) => l.querySelector('span')?.textContent?.trim().startsWith(label))?.querySelector<HTMLInputElement | HTMLSelectElement>('input, select')
      const tab = async (t: string) => {
        ;[...document.querySelectorAll<HTMLButtonElement>('.dlg .tabs button')].find((b) => b.textContent?.startsWith(t))?.click()
        await new Promise((r) => setTimeout(r, 150))
      }
      const ready = () => !!document.querySelector<HTMLButtonElement>('.dlg footer .primary') && !document.querySelector<HTMLButtonElement>('.dlg footer .primary')!.disabled
      if (sliceDemo === 'custom-edit') {
        chooseMachine('Boaty Test Printer')
        openPrinterEditor('Boaty Test Printer')
      } else {
        if (sl.catalog?.machines.some((x) => x.name === 'Boaty Test Printer')) {
          for (const k of ['process', 'filament'] as const) for (const p of sl.catalog![k === 'process' ? 'processes' : 'filaments'].filter((x) => x.name.endsWith('@Boaty Test Printer'))) await window.api.engine.deleteCustom(k, p.name)
          sl.catalog = await window.api.engine.deleteCustom('machine', 'Boaty Test Printer')
        }
        openPrinterEditor()
      }
      const t0 = performance.now()
      if (!(await until(ready, 90_000))) throw new Error('editor never loaded its defaults')
      if (sliceDemo === 'custom') {
        setIn(document.querySelector<HTMLInputElement>('.dlg .top input'), 'Boaty Test Printer')
        setIn(fieldByLabel('Bed width X'), '220')
        setIn(fieldByLabel('Bed depth Y'), '180')
        setIn(fieldByLabel('Max height'), '150')
        setIn(fieldByLabel('Retraction'), '5.2')
        setIn(fieldByLabel('Heated bed'), 'no')
        await tab('Heating')
        setIn(fieldByLabel('Nozzle'), '213')
        setIn(fieldByLabel('Fan max'), '77')
        await tab('Print settings')
        setIn(fieldByLabel('Walls'), '4')
        await tab('All settings')
        setIn(document.querySelector<HTMLInputElement>('.dlg .search'), 'skirt_distance')
        document.querySelector<HTMLInputElement>('.dlg .search')!.dispatchEvent(new Event('input', { bubbles: true }))
        await new Promise((r) => setTimeout(r, 150))
        setIn(document.querySelector<HTMLInputElement>('.dlg .all .row input'), '7')
      } else {
        await tab('Heating')
        console.log(`custom-edit loaded: nozzle=${(fieldByLabel('Nozzle') as HTMLInputElement).value} changed=${document.querySelectorAll('.dlg .field.chg').length}`)
        setIn(fieldByLabel('Nozzle'), '208')
      }
      const shot = document.querySelector('.dlg .tabs')?.textContent
      console.log(`custom editor tabs: ${shot}`)
      document.querySelector<HTMLButtonElement>('.dlg footer .primary')!.click()
      if (!(await until(() => !sl.editor, 30_000))) throw new Error(document.querySelector('.dlg .err')?.textContent ?? 'save failed')
      const m = sl.catalog?.machines.find((x) => x.name === sl.settings.machine)
      console.log(`custom saved: machine=${sl.settings.machine} vendor=${m?.vendor} custom=${m?.custom} heatedBed=${m?.heatedBed} process=${sl.settings.process} filament=${sl.settings.filament}`)
      await until(() => BED.x === 220 && BED.y === 180, 90_000)
      console.log(`custom bed: ${BED.x} x ${BED.y} x ${BED.z} after ${Math.round(performance.now() - t0)} ms`)
    } else if (sliceDemo.startsWith('editor:')) {
      // Leave the printer editor open on a tab, for a screenshot.
      chooseMachine('Anycubic Mega X 0.4 nozzle')
      openPrinterEditor('Anycubic Mega X 0.4 nozzle')
      await until(() => !!document.querySelector<HTMLButtonElement>('.dlg footer .primary:not([disabled])'), 90_000)
      ;[...document.querySelectorAll<HTMLButtonElement>('.dlg .tabs button')].find((b) => b.textContent?.startsWith(sliceDemo.slice(7)))?.click()
      await new Promise((r) => setTimeout(r, 500))
      console.log(`editor open: ${document.querySelectorAll('.dlg .field').length} fields, ${document.querySelectorAll('.dlg .field.chg').length} changed`)
      return
    } else if (sliceDemo.startsWith('fil:')) {
      // "fil:<printer>|<filament>": slice with a given filament on a given printer.
      const [mach, fil] = sliceDemo.slice(4).split('|')
      chooseMachine(mach!)
      if (fil) setPreset('filament', fil)
      await until(() => BED.x !== 0, 60_000)
      console.log(`fil: ${sl.settings.machine} / ${sl.settings.process} / ${sl.settings.filament} bed=${BED.x}x${BED.y}x${BED.z}`)
    } else chooseMachine(sliceDemo)
    const heatTool = (window as unknown as { __demoTool?: string }).__demoTool
    if (heatTool?.startsWith('brand:')) {
      // Pick a brand in the Slice panel and list what the Printer menu then offers.
      await until(() => document.querySelectorAll('.field select').length > 1, 30_000)
      await new Promise((r) => setTimeout(r, 500))
      const fieldSel = (name: string) => [...document.querySelectorAll('label.field')].find((l) => l.querySelector('span')?.textContent?.trim() === name)?.querySelector('select')
      const [brandSel, printerSel] = [fieldSel('Brand'), fieldSel('Printer')]
      brandSel!.value = heatTool.slice(6)
      brandSel!.dispatchEvent(new Event('change', { bubbles: true }))
      await new Promise((r) => setTimeout(r, 300))
      const opts = [...printerSel!.options].map((x) => x.textContent)
      console.log(`brand ${brandSel!.value}: shown="${printerSel!.selectedOptions[0]?.textContent}" options=${opts.length} megaX=${opts.some((t) => t?.includes('Mega X'))} last=${opts.at(-1)}`)
      return
    }
    if (heatTool?.startsWith('adhesion:')) {
      // "adhesion:<overrides JSON>": slice with these settings and report the brim and skirt in the G-code.
      // "preset" clicks that Bed adhesion button; "show" stops there for a screenshot.
      await until(() => BED.x !== 0 && !!document.querySelector('.adhesion .presets'), 60_000)
      clearOverrides()
      await new Promise((r) => setTimeout(r, 1500)) // the preset's values load
      const rv = await window.api.engine.resolve({ machine: sl.settings.machine, process: sl.settings.process || undefined, filament: sl.settings.filament || undefined })
      console.log(`adhesion resolved: filament_type=${rv.filament_type} brim_width=${rv.brim_width} keys=${Object.keys(rv).length}`)
      await new Promise((r) => setTimeout(r, 500)) // the panel has them too
      const { preset, show, ...rest } = JSON.parse(heatTool.slice(9)) as Record<string, unknown>
      if (preset) [...document.querySelectorAll<HTMLButtonElement>('.adhesion .presets button')].find((b) => b.textContent?.trim().startsWith(String(preset)))?.click()
      for (const [k, v] of Object.entries(rest)) setOverride(k as keyof SliceOverrides, v as never)
      await new Promise((r) => setTimeout(r, 200))
      console.log(`adhesion set: ${JSON.stringify($state.snapshot(sl.settings.overrides))} suggest=${document.querySelector('.adhesion .suggest')?.textContent?.trim()} tagged=${document.querySelector('.adhesion .tag')?.parentElement?.textContent?.trim()}`)
      if (show) {
        document.querySelector('.adhesion')?.scrollIntoView({ block: 'start' })
        const more = document.querySelector<HTMLDetailsElement>('.adhesion details')
        if (more && show === 'more') more.open = true
        return
      }
      await slice()
      if (sl.error || !sl.result?.jobId) return console.log(`adhesion: FAILED ${sl.error}`)
      const g = new TextDecoder().decode(await window.api.engine.readGcode(sl.result.jobId))
      const cfg = (k: string) => g.match(new RegExp(`^; ${k} = (.*)$`, 'm'))?.[1]
      const types = [...g.matchAll(/^;TYPE:(.*)$/gm)].map((m) => m[1]!)
      const count = (t: string) => types.filter((x) => x === t).length
      // How far the first layer reaches, to see the brim's size.
      const first = g.slice(0, g.search(/^;LAYER_CHANGE[\s\S]*?^;LAYER_CHANGE/m) > 0 ? g.indexOf(';LAYER_CHANGE', g.indexOf(';LAYER_CHANGE') + 1) : g.length)
      const xs = [...first.matchAll(/^G1 X([\d.-]+) Y([\d.-]+).* E/gm)].map((m) => [+m[1]!, +m[2]!])
      const ext = xs.length ? `${(Math.max(...xs.map((p) => p[0]!)) - Math.min(...xs.map((p) => p[0]!))).toFixed(1)}x${(Math.max(...xs.map((p) => p[1]!)) - Math.min(...xs.map((p) => p[1]!))).toFixed(1)}` : '?'
      console.log(`adhesion: brim_type=${cfg('brim_type')} brim_width=${cfg('brim_width')} gap=${cfg('brim_object_gap')} ears=${cfg('brim_ears_max_angle')}/${cfg('brim_ears_detection_length')} skirt_loops=${cfg('skirt_loops')} skirt_distance=${cfg('skirt_distance')} raft=${cfg('raft_layers')} fanOff=${cfg('close_fan_the_first_x_layers')} w1=${cfg('initial_layer_line_width')} v1=${cfg('initial_layer_speed')} shield=${cfg('draft_shield')} | Brim=${count('Brim')} Skirt=${count('Skirt')} types=${[...new Set(types)].join(',')} firstLayer=${ext}`)
      return
    }
    if (heatTool?.startsWith('quality:')) {
      // Choose a quality preset the way a person would: click its button in the Slice panel.
      // "quality:<preset>:show" stops there (for a screenshot of the panel) instead of slicing.
      const [label, show] = heatTool.slice(8).split(':')
      await until(() => !!document.querySelector('.quality .presets'), 30_000)
      await new Promise((r) => setTimeout(r, 1500)) // the preset's values load
      ;[...document.querySelectorAll<HTMLButtonElement>('.quality .presets button')].find((b) => b.textContent?.trim() === label)?.click()
      await new Promise((r) => setTimeout(r, 300))
      const ranges = ws.parts.length
      console.log(`quality ${label}: ${JSON.stringify($state.snapshot(sl.settings.overrides))} parts=${ranges} note=${document.querySelector('.quality .hint.small:last-of-type')?.textContent?.trim()}`)
      document.querySelector('.quality')?.scrollIntoView({ block: 'start' })
      if (show) {
        const more = document.querySelector<HTMLDetailsElement>('.quality details')
        if (more) more.open = true
        return
      }
    }
    if (heatTool === 'heat-overhang' || heatTool === 'heat-thickness') {
      ws.layout = 'workspace'
      ws.sidebarTab = 'model'
      const { heat, setHeat } = await import('../features/workspace/heatmap.svelte')
      setHeat(heatTool === 'heat-overhang' ? 'overhang' : 'thickness')
      await until(() => !heat.busy, 60_000)
      await new Promise((r) => setTimeout(r, 300))
      document.querySelector('.sidebar .scroll .legend')?.scrollIntoView({ block: 'center' })
      console.log(`heat ${heat.mode}: problem=${heat.problemPct.toFixed(2)}% worst=${heat.worst.toFixed(2)} error=${heat.error}`)
      return
    }
    if (heatTool === 'picture' || heatTool === 'logo') {
      ws.layout = 'workspace'
      ws.sidebarTab = 'model'
      const { picture, makeRelief, makeLogo } = await import('../features/model-editor/picture.svelte')
      const { rasterFromRGBA, hasTransparency } = await import('../engine/geometry/image')
      const c = new OffscreenCanvas(400, 300)
      const g = c.getContext('2d')!
      if (heatTool === 'picture') {
        const grad = g.createLinearGradient(0, 0, 400, 0)
        grad.addColorStop(0, '#000')
        grad.addColorStop(1, '#fff')
        g.fillStyle = grad
        g.fillRect(0, 0, 400, 300)
        g.fillStyle = '#fff'
        g.beginPath()
        g.arc(200, 150, 80, 0, Math.PI * 2)
        g.fill()
      } else {
        g.fillStyle = '#123'
        g.beginPath()
        for (let k = 0; k < 10; k++) {
          const r = k % 2 ? 50 : 130
          const a = (k * Math.PI) / 5 - Math.PI / 2
          g.lineTo(200 + r * Math.cos(a), 150 + r * Math.sin(a))
        }
        g.fill()
      }
      const raster = rasterFromRGBA(g.getImageData(0, 0, 400, 300).data, 400, 300)
      picture.current = { name: heatTool === 'picture' ? 'gradient' : 'star', raster, thumb: '', svg: false, clear: hasTransparency(raster) }
      picture.open = true
      const before = ws.models.length
      if (heatTool === 'picture') await makeRelief({ mode: 'lithophane', widthMm: 80, minMm: 0.8, maxMm: 3, border: 3 })
      else {
        // A flat-topped block to raise the logo from.
        await addShape('box', 50)
        await until(() => !ws.working, 30_000)
        await makeLogo({ heightMm: 30, depth: 2, threshold: 0.5, invert: false, mode: 'emboss', place: 'top' })
        await until(() => !ws.working, 60_000)
      }
      await until(() => !!ws.report && !ws.checking, 30_000).catch(() => {})
      console.log(`picture ${heatTool}: models ${before}->${ws.models.length} active=${ws.models.find((m) => m.id === ws.activeId)?.name} verdict=${ws.report?.verdict} tris=${ws.report?.stats.triangles} watertight=${ws.report?.stats.watertight} vol=${ws.report?.stats.volumeCm3} error=${picture.error} note=${ws.fixNote}`)
      document.querySelector('.pic')?.scrollIntoView({ block: 'center' })
      return
    }
    if ((window as unknown as { __demoTool?: string }).__demoTool === 'calib') {
      for (const [kind, prm] of [['temperature', { from: 215, to: 195, step: 5 }], ['flow', { from: 0.9, to: 1.1, step: 0.05 }], ['retraction', { from: 1, to: 5, step: 1 }], ['pressure-advance', { from: 0, to: 0.08, step: 0.02 }]] as const) {
        await openCalibration(kind, prm)
        await slice()
        if (sl.error || !sl.result?.jobId) {
          console.log(`calib ${kind}: FAILED ${sl.error}`)
          continue
        }
        const g = new TextDecoder().decode(await window.api.engine.readGcode(sl.result.jobId))
        const retracts = [...g.matchAll(/^G1 E(-[\d.]+) F/gm)].map((m) => Number(m[1]))
        console.log(`calib ${kind}: ${sl.result.summary?.printTime} layers=${sl.preview.layers} M104=${(g.match(/^M104 S\d+/gm) ?? []).slice(0, 8).join(',')} M900=${(g.match(/^M900 K[\d.]+/gm) ?? []).join(',')} flows=${[...new Set(g.match(/; print_flow_ratio = .*/g) ?? [])].join('')} retractRange=${Math.min(...retracts)}..${Math.max(...retracts)} boaty=${(g.match(/; Boaty: /g) ?? []).length}`)
      }
      ws.layout = 'workspace'
      return
    }
    if ((window as unknown as { __demoTool?: string }).__demoTool === 'paint') {
      // Paint overhang supports, add a settings modifier and a colour change, then slice.
      ws.layout = 'workspace'
      setTool('paint')
      const painted = paintOverhangs()
      addModifier('modifier')
      addLayerAction({ z: 5, kind: 'color', value: 'Red' })
      addLayerAction({ z: 8, kind: 'pause', value: 'Insert magnet' })
      const plate = plateForSlicing()
      console.log(`paint: painted=${painted} objects=${plate?.objects.length} modifiers=${plate?.objects[0]?.modifiers?.length} paintLayers=${Object.keys(plate?.objects[0]?.paint ?? {}).join(',')}`)
    }
    await slice()
    if (sl.error) throw new Error(sl.error)
    if ((window as unknown as { __demoTool?: string }).__demoTool === 'paint' && sl.result?.jobId) {
      const g = new TextDecoder().decode(await window.api.engine.readGcode(sl.result.jobId))
      console.log(`paint gcode: M600=${(g.match(/^M600/gm) ?? []).length} pause=${/Boaty: pause/.test(g)} support=${/;TYPE:Support/.test(g)} solid=${(g.match(/;TYPE:Internal solid infill/g) ?? []).length}`)
      setTool('paint')
      // Project round trip: save every plate, close it, open the project again.
      const before = plateForSlicing()!.objects[0]!
      const { data, plates } = buildProject()
      const oldId = ws.activeId!
      closeModel(oldId)
      await openProjectBytes('demo.boaty', data)
      await new Promise((r) => setTimeout(r, 300))
      const after = plateForSlicing()!
      const sup = (o: typeof before) => o.paint?.supports?.reduce((n, v) => n + (v ? 1 : 0), 0) ?? 0
      console.log(`project: bytes=${data.byteLength} plates=${plates} reopened=${ws.models.length} objects=${after.objects.length} modifiers=${after.objects[0]?.modifiers?.length} paint ${sup(before)}->${sup(after.objects[0]!)} actions=${layerActionsOf(ws.activeId).length}`)
    }
    await until(() => sl.preview.ready)
    setPreviewLayer(Math.round(sl.preview.layers * 0.6))
    await new Promise((r) => setTimeout(r, 300))
    const scroller = document.querySelector('.sidebar .scroll')
    if (scroller) scroller.scrollTop = scroller.scrollHeight

    // Upload test against local mock printers (tests/mock-printers.mjs), then remove them.
    const port = Number((window as unknown as { __demoPrinters?: string }).__demoPrinters)
    if (port && sl.result?.jobId) {
      const api = window.api.printers
      const setups = [
        { name: 'Mock OctoPrint', kind: 'octoprint' as const, url: `127.0.0.1:${port}`, secret: 'octo-test-key' },
        { name: 'Mock Moonraker', kind: 'moonraker' as const, url: `http://127.0.0.1:${port + 1}`, secret: 'moon-test-key' },
        { name: 'Mock PrusaLink', kind: 'prusalink' as const, url: `http://127.0.0.1:${port + 2}/`, username: 'maker', secret: 'prusa-test-pass' },
        { name: 'Wrong key', kind: 'octoprint' as const, url: `127.0.0.1:${port}`, secret: 'nope' },
        { name: 'Nobody home', kind: 'octoprint' as const, url: `127.0.0.1:${port + 9}`, secret: 'x' },
      ]
      for (const s of setups) {
        const list = await api.save(s)
        const p = list.find((x) => x.name === s.name)!
        const t = await api.test(p.id)
        const r = await api.send({ printerId: p.id, jobId: sl.result.jobId, startPrint: s.kind !== 'moonraker' })
        console.log(`printer ${s.name}: secretStored=${p.hasSecret} url=${p.url} test=${t.ok}:${t.detail} send=${r.ok}:${r.detail}`)
        await api.remove(p.id)
      }
      sl.printers = await api.list()
    }
    console.log(`slice: ${sl.result?.summary?.printTime} ${sl.result?.summary?.filamentG}g layers=${sl.preview.layers} features=${sl.preview.features.map((f) => f.name).join('/')}`)
    // A transform tool open over the toolpath preview (to check the two don't overlap).
    const demoTool = (window as unknown as { __demoTool?: string }).__demoTool
    if (demoTool === 'play') {
      // Play the print from the bottom, then pause part way to show the ghost nozzle mid-print.
      restartPlayback()
      setPlaySpeed(3)
      togglePlayback()
      const t0 = performance.now()
      await new Promise((r) => setTimeout(r, 2500))
      togglePlayback()
      console.log(`play: paused=${!sl.preview.playing} layer=${sl.preview.layer}/${sl.preview.layers} done=${(sl.preview.done * 100).toFixed(1)}% after ${Math.round(performance.now() - t0)} ms`)
      seekPlayback(0.45)
      await new Promise((r) => setTimeout(r, 300))
      console.log(`seek: layer=${sl.preview.layer} done=${(sl.preview.done * 100).toFixed(1)}%`)
      ws.layout = 'workspace'
      await new Promise((r) => setTimeout(r, 400))
    }
    if (demoTool === 'preview') {
      ws.layout = 'workspace'
      for (const m of COLOR_MODES) {
        setColorMode(m.id)
        const sc = sl.preview.scale
        console.log(`colour ${m.id}: ${sc ? `${sc.min.toFixed(2)}..${sc.max.toFixed(2)} ${sc.unit}` : 'features'} legend=${document.querySelector('.legend .scale') ? 'gradient' : 'features'}`)
      }
      setColorMode('speed')
      // Playback walks travel moves too: play at top speed until it ends.
      restartPlayback()
      setPlaySpeed(5)
      togglePlayback()
      const t0 = performance.now()
      await until(() => !sl.preview.playing, 120_000)
      console.log(`play through: done=${(sl.preview.done * 100).toFixed(1)}% layer=${sl.preview.layer}/${sl.preview.layers} in ${Math.round(performance.now() - t0)} ms`)
      // Slice again with other settings, then compare.
      setOverride('infill', 40)
      await slice()
      await until(() => sl.preview.ready)
      console.log(`compare: previous=${sl.previous?.name} ${sl.previous?.summary.printTime} -> ${sl.result?.summary?.printTime} rows=${document.querySelectorAll('.cmp tr').length} changes=${[...document.querySelectorAll('.cmp li')].map((li) => li.textContent).join(' | ')}`)
      setOverride('infill', undefined)
      ;(document.querySelector('.cmp') as HTMLDetailsElement | null)?.setAttribute('open', '')
      // Open a G-code file from disk (BIRDY_DEMO_GCODE).
      await openGcodeFile()
      await until(() => sl.preview.ready || !!sl.error, 60_000)
      console.log(`open gcode: external=${sl.external} name=${sl.result?.gcodeName} layers=${sl.preview.layers} time=${sl.result?.summary?.printTime} error=${sl.error} colour=${sl.preview.colorMode}`)
      setColorMode('feature')
      setPreviewLayer(Math.round(sl.preview.layers * 0.7))
      await new Promise((r) => setTimeout(r, 400))
    }
    if (demoTool === 'workshop') {
      const spool = addSpool({ name: 'Demo PLA', material: 'PLA', color: '#f5c400', totalG: 1000, price: 20 })
      const wport = Number((window as unknown as { __demoPrinters?: string }).__demoPrinters)
      const list = await window.api.printers.save({ name: 'Mock OctoPrint', kind: 'octoprint', url: `127.0.0.1:${wport}`, secret: 'octo-test-key' })
      sl.printers = list
      const mock = list.find((x) => x.name === 'Mock OctoPrint')!
      choosePrinter(mock.id)
      sl.startPrint = true
      await sendToPrinter()
      await new Promise((r) => setTimeout(r, 500))
      console.log(`workshop send: ${sl.sendResult?.ok}:${sl.sendResult?.detail} spool used=${activeSpool()?.usedG} (slice ${sl.result?.summary?.filamentG} g) id=${spool.id === workshop.activeSpool}`)
      await addToQueue()
      await addToQueue()
      await new Promise((r) => setTimeout(r, 300))
      console.log(`workshop queue: ${workshop.queue.length} entries: ${workshop.queue.map((q) => `${q.name}/${q.fileName}/${q.size}`).join(', ')}`)
      watchStatus(mock, { state: 'printing', detail: 'Printing', file: 'x.gcode', progress: 0.5, elapsed: 10, remaining: 10, hotend: 205, hotendTarget: 205, bed: 60, bedTarget: 60, camera: false })
      watchStatus(mock, { state: 'done', detail: 'Done', file: 'x.gcode', progress: 1, elapsed: 20, remaining: 0, hotend: 205, hotendTarget: 0, bed: 60, bedTarget: 0, camera: false })
      await new Promise((r) => setTimeout(r, 500))
      console.log(`workshop event: ${workshop.events[0]?.text} | outcome=${historyState.entries.find((e) => e.printer === 'Mock OctoPrint')?.outcome} due=${dueMaintenance().length}`)
      const first = workshop.queue[0]!
      const r = await window.api.queue.send(first.id, mock.id, false)
      await new Promise((r2) => setTimeout(r2, 300))
      console.log(`workshop queue send: ${r.ok}:${r.detail} left=${workshop.queue.length}`)
      await window.api.printers.remove(mock.id)
      ui.libraryTab = 'workshop'
      ws.layout = 'library'
      await new Promise((r2) => setTimeout(r2, 600))
    }
    if (demoTool === 'timelapse') {
      setNotify({ desktop: false })
      const mport = Number((window as unknown as { __demoPrinters?: string }).__demoPrinters) + 1
      const list = await window.api.printers.save({ name: 'Mock Klipper', kind: 'moonraker', url: `http://127.0.0.1:${mport}`, secret: 'moon-test-key' })
      const kl = list.find((x) => x.name === 'Mock Klipper')!
      setBarHidden(false)
      setTimelapse(kl.id, true)
      setEvery(5)
      refreshPrinters()
      const t0 = performance.now()
      await until(() => (tl.active[kl.id]?.frames ?? 0) >= 3 || tl.videos.length > 0, 120_000)
      console.log(`timelapse recording: frames=${tl.active[kl.id]?.frames ?? tl.videos[0]?.frames} after ${Math.round(performance.now() - t0)} ms`)
      const objs = await window.api.printers.objects(kl.id)
      const ex = await window.api.printers.exclude(kl.id, objs.objects[1]!.name)
      const bad = await window.api.printers.exclude(kl.id, 'NOT_THERE')
      const after = await window.api.printers.objects(kl.id)
      console.log(`objects: supported=${objs.supported} ${objs.objects.map((o) => o.name).join(',')} exclude=${ex.ok}:${ex.detail} bad=${bad.ok}:${bad.detail} excluded=${after.objects.filter((o) => o.excluded).map((o) => o.name).join(',')}`)
      refreshPrinters()
      await until(() => tl.videos.length > 0 || !!tl.error, 90_000)
      console.log(`timelapse video: ${tl.videos[0]?.path} frames=${tl.videos[0]?.frames} error=${tl.error} event=${workshop.events[0]?.text}`)
      await window.api.printers.remove(kl.id)
    }
    if (demoTool === 'move' || demoTool === 'scale' || demoTool === 'rotate') {
      ws.layout = 'workspace'
      await new Promise((r) => setTimeout(r, 200))
      // Click the tool's rail button: it picks the tool; clicking it again hides and shows its panel.
      const label = demoTool[0]!.toUpperCase() + demoTool.slice(1)
      const btn = () => document.querySelector<HTMLButtonElement>(`.toolrail button[aria-label="${label}"]`)
      const panel = () => !!document.querySelector('.opts')
      const step = async (what: string) => {
        btn()!.click()
        await new Promise((r) => setTimeout(r, 150))
        console.log(`tool ${what}: tool=${ws.tool} panel=${panel()} expanded=${btn()!.getAttribute('aria-expanded')}`)
      }
      if (ws.tool === demoTool) setTool('select')
      await step('pick')
      await step('again')
      await step('again')
    }
    if ((window as unknown as { __demoSave?: boolean }).__demoSave) {
      await saveGcode()
      console.log(`save: notice=${ws.notice?.text} error=${sl.error}`)
      // With a chosen folder (BIRDY_DEMO_FOLDER), saves go straight there and never overwrite.
      await chooseGcodeFolder()
      if (sl.gcodeFolder) {
        for (let i = 0; i < 2; i++) {
          await saveGcode()
          console.log(`save folder=${sl.gcodeFolder} label=${folderLabel(sl.gcodeFolder)}: notice=${ws.notice?.text} error=${sl.error}`)
        }
      }
    }
    if (sl.result?.jobId) {
      // What the engine actually used, from the G-code's settings block.
      const text = new TextDecoder().decode(await window.api.engine.readGcode(sl.result.jobId))
      const pick = (k: string) => new RegExp(`^; ${k} = (.*)$`, 'm').exec(text)?.[1]
      console.log(`gcode: ${['printable_area', 'printable_height', 'retraction_length', 'nozzle_temperature', 'hot_plate_temp', 'fan_max_speed', 'wall_loops', 'skirt_distance', 'filament_type', 'gcode_flavor', 'outer_wall_speed', 'layer_height'].map((k) => `${k}=${pick(k)}`).join(' ')}`)
    }
  }
  ;(window as unknown as { __setTheme: (id: string, open: boolean) => void }).__setTheme = (id, open) => {
    const a = ACCENTS.find((x) => x.id === id)
    if (a) applyAccent(a)
    else if (/^#[0-9a-f]{6}$/i.test(id)) applyCustomAccent(id)
    theme.panelOpen = open
  }
  ;(window as unknown as { __models: (folder: string, open?: string) => Promise<string> }).__models = async (folder, open) => {
    setModelsOpen(true)
    if (folder === '!import') {
      await importModelsFromDownloads()
      folder = ''
      console.log(`models import: ${modelsState.notice}`)
    }
    openModelsFolder(folder)
    await until(() => !modelsState.loading && modelsState.entries.length > 0, 5000)
    await until(() => modelsState.entries.every((e) => e.kind !== 'model' || !!modelsState.thumbs[e.rel]), 15_000)
    if (open && /\.zip$/i.test(open)) {
      await openZipFromPanel(open)
      // The unzipped folder opens in the explorer by itself.
      await until(() => !modelsState.loading && !!modelsState.cwd && modelsState.entries.length > 0, 8000)
      console.log(`models unzip: cwd=${modelsState.cwd} notice=${modelsState.notice}`)
    } else if (open) await openModelsModel(open)
    return modelsState.entries.map((e) => `${e.kind}:${e.name}${modelsState.thumbs[e.rel] ? '+thumb' : ''}`).join(', ')
  }
  window.__setLayout = (l: string) => {
    if (l === 'browse' || l === 'split' || l === 'workspace' || l === 'library') ws.layout = l
  }
}
