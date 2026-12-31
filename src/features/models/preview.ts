// Small 3D previews in the Models panel. Each model is read once into a light copy (kept for the
// ones looked at last), and one small renderer draws whichever is being looked at.
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { ModelsEntry } from '../../types/ipc'
import type { PreviewJob, PreviewMesh } from '../../engine/three/previewMesh.worker'
import { parseModel } from '../../engine/loaders/loadModel'
import { worldTriangles } from '../../engine/geometry/runPrintCheck'

/** Other formats are read on the UI thread, so big ones are left alone. */
const MAX_OTHER = 40 * 1024 * 1024
const KEEP = 24
const cache = new Map<string, Promise<PreviewMesh>>()

export const canPreview = (e: ModelsEntry) => e.kind === 'model' && (/\.stl$/i.test(e.name) || e.size <= MAX_OTHER)
const keyOf = (e: ModelsEntry) => `${e.rel}|${e.mtime}|${e.size}`

export function previewMesh(e: ModelsEntry): Promise<PreviewMesh> {
  const key = keyOf(e)
  const had = cache.get(key)
  if (had) {
    cache.delete(key)
    cache.set(key, had)
    return had
  }
  const made = load(e)
  cache.set(key, made)
  made.catch(() => cache.delete(key))
  if (cache.size > KEEP) cache.delete(cache.keys().next().value!)
  return made
}

/** One file at a time: they can be hundreds of megabytes. */
let line: Promise<unknown> = Promise.resolve()
function load(e: ModelsEntry): Promise<PreviewMesh> {
  const next = line.then(async () => {
    const file = await window.api.models.read(e.rel)
    if (file.format === 'stl') return thin({ stl: file.data })
    const { root } = await parseModel(file)
    const tris = worldTriangles(root).positions
    root.traverse((o) => (o as THREE.Mesh).geometry?.dispose())
    return thin({ tris })
  })
  line = next.catch(() => {})
  return next
}

function thin(job: PreviewJob): Promise<PreviewMesh> {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('../../engine/three/previewMesh.worker.ts', import.meta.url), { type: 'module' })
    w.onmessage = (m: MessageEvent<{ result?: PreviewMesh; error?: string }>) => {
      w.terminate()
      if (m.data.result) resolve(m.data.result)
      else reject(new Error(m.data.error ?? 'Could not read it.'))
    }
    w.onerror = (m) => {
      w.terminate()
      reject(new Error(m.message || 'Could not read it.'))
    }
    const data = 'stl' in job ? job.stl : job.tris
    // Handed over when it owns its memory; a view into something bigger is copied.
    w.postMessage(job, data.byteLength === data.buffer.byteLength ? [data.buffer as ArrayBuffer] : [])
  })
}

let stage: { renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; key: THREE.DirectionalLight; fill: THREE.DirectionalLight; mesh: THREE.Mesh } | null = null
function getStage() {
  if (stage) return stage
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true })
  renderer.setClearColor(0x000000, 0)
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  const scene = new THREE.Scene()
  scene.add(new THREE.HemisphereLight(0xffffff, 0x4a4f58, 1.1))
  const key = new THREE.DirectionalLight(0xffffff, 1.7)
  // From the eye itself, so whatever side is looked at is never black.
  const fill = new THREE.DirectionalLight(0xffffff, 0.9)
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ color: '#C9CED6', roughness: 0.62, metalness: 0.04, side: THREE.DoubleSide }))
  scene.add(key, fill, mesh)
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 1000)
  camera.up.set(0, 0, 1)
  return (stage = { renderer, scene, camera, key, fill, mesh })
}

/** Puts a model on the stage, seen from the front corner. Returns its centre and radius. */
function setUp(m: PreviewMesh) {
  const s = getStage()
  s.mesh.geometry.dispose()
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(m.position, 3))
  g.setAttribute('normal', new THREE.BufferAttribute(m.normal, 3))
  g.setIndex(new THREE.BufferAttribute(m.index, 1))
  g.computeBoundingSphere()
  s.mesh.geometry = g
  const { center, radius } = g.boundingSphere!
  s.camera.near = radius / 50
  s.camera.far = radius * 40
  return { center: center.clone(), radius }
}
function look(center: THREE.Vector3, radius: number, turn: number, aspect = 1) {
  const s = getStage()
  s.camera.aspect = aspect
  const dist = (radius / Math.sin(THREE.MathUtils.degToRad(15))) * 1.02 * Math.max(1, 1 / aspect)
  const dir = new THREE.Vector3(1, -1.25, 0.85).normalize().applyAxisAngle(new THREE.Vector3(0, 0, 1), turn)
  s.camera.position.copy(center).addScaledVector(dir, dist)
  s.camera.lookAt(center)
  s.camera.updateProjectionMatrix()
  light(radius)
}
const light = (radius: number) => {
  const s = getStage()
  // The stage turns around the model, which need not sit at the origin.
  const from = s.camera.position.clone().sub(s.mesh.geometry.boundingSphere!.center)
  s.key.position.copy(from).add(new THREE.Vector3(0, 0, radius * 2))
  s.fill.position.copy(from)
}

/** What stops the preview on show now, since there is one stage for all of them. */
let leave: (() => void) | null = null

/** A still picture of a model, for its card. Not while someone is looking at another one. */
export async function previewPicture(e: ModelsEntry, size: number): Promise<string> {
  const m = await previewMesh(e)
  while (leave) await new Promise((r) => setTimeout(r, 200))
  const s = getStage()
  s.renderer.setPixelRatio(1)
  s.renderer.setSize(size, size, false)
  const { center, radius } = setUp(m)
  look(center, radius, 0)
  s.renderer.render(s.scene, s.camera)
  return s.renderer.domElement.toDataURL('image/webp', 0.85)
}

/**
 * Shows a live preview in `host`. It turns by itself; with `controls` it can be spun with the mouse
 * and zoomed with the wheel. Returns what stops it.
 */
export function showPreview(host: HTMLElement, m: PreviewMesh, controls: boolean): () => void {
  leave?.()
  const s = getStage()
  const canvas = s.renderer.domElement
  const w = Math.max(1, host.clientWidth)
  const h = Math.max(1, host.clientHeight)
  s.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio))
  s.renderer.setSize(w, h, false)
  Object.assign(canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', touchAction: 'none' })
  const { center, radius } = setUp(m)
  look(center, radius, 0, w / h)
  host.append(canvas)
  let orbit: OrbitControls | null = null
  let held = false
  if (controls) {
    orbit = new OrbitControls(s.camera, canvas)
    orbit.target.copy(center)
    orbit.enablePan = false
    orbit.enableDamping = true
    orbit.dampingFactor = 0.12
    orbit.minDistance = radius * 0.6
    orbit.maxDistance = radius * 8
    orbit.addEventListener('start', () => (held = true))
    orbit.update()
  }
  const from = performance.now()
  let raf = 0
  const draw = () => {
    raf = requestAnimationFrame(draw)
    // Turns once every eight seconds, until someone takes hold of it.
    if (!held) {
      const turn = ((performance.now() - from) / 8000) * Math.PI * 2
      if (orbit) {
        orbit.autoRotate = true
        orbit.autoRotateSpeed = 7.5
      } else look(center, radius, turn, w / h)
    } else if (orbit) orbit.autoRotate = false
    orbit?.update()
    light(radius)
    s.renderer.render(s.scene, s.camera)
  }
  draw()
  const stop = () => {
    if (leave !== stop) return
    leave = null
    cancelAnimationFrame(raf)
    orbit?.dispose()
    canvas.remove()
  }
  leave = stop
  return stop
}
