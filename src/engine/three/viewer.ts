import { lightMesh } from './lightMesh'
import type { PackedMesh } from './packMesh'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { TrackballControls } from 'three/examples/jsm/controls/TrackballControls.js'
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import type { GcodePreview } from '../gcode/parseGcode'
import type { MarkKey, PrintMarks } from '../geometry/printCheck'

// 3D printing convention: Z is up, the build plate is the XY plane, units are millimetres.
THREE.Object3D.DEFAULT_UP.set(0, 0, 1)

export type Tool = 'select' | 'move' | 'rotate' | 'scale' | 'paint' | 'measure' | 'pin' | 'sculpt'

/** Where a pointer meets the model: the part (a direct child of the model), the world point and
 * normal, and the triangle's index in the part's own triangle order (as worldTriangles lists them). */
export interface SurfaceHit {
  part: THREE.Object3D
  point: THREE.Vector3
  normal: THREE.Vector3
  tri: number
}
export type ViewPreset = 'iso' | 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom'
export type Projection = 'perspective' | 'orthographic'

/** Straight grid lines over a w x d plate centred on the origin, every `step` mm. */
function gridLines(w: number, d: number, step: number, z: number): THREE.BufferGeometry {
  const pts: number[] = []
  const hw = w / 2
  const hd = d / 2
  for (let x = 0; x <= w + 1e-6; x += step) pts.push(x - hw, -hd, z, x - hw, hd, z)
  for (let y = 0; y <= d + 1e-6; y += step) pts.push(-hw, y - hd, z, hw, y - hd, z)
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
  return g
}

const VIEW_DIRS: Record<ViewPreset, THREE.Vector3> = {
  iso: new THREE.Vector3(1, -1.25, 0.95),
  front: new THREE.Vector3(0, -1, 0),
  back: new THREE.Vector3(0, 1, 0),
  left: new THREE.Vector3(-1, 0, 0),
  right: new THREE.Vector3(1, 0, 0),
  // A hair off-axis so orbit controls keep a stable "up" when looking straight down/up.
  top: new THREE.Vector3(0, -0.0001, 1),
  bottom: new THREE.Vector3(0, -0.0001, -1),
}

/** Highlight colours for problem areas (HDR where they should glow). */
export const MARK_STYLE: Record<MarkKey, { color: string; kind: 'edges' | 'faces' | 'points' }> = {
  openEdges: { color: '#FF3344', kind: 'edges' },
  holeCenters: { color: '#FF3344', kind: 'points' },
  nonManifoldEdges: { color: '#FF8A1F', kind: 'edges' },
  flippedFaces: { color: '#FF2BD6', kind: 'faces' },
  degenerate: { color: '#FFE14D', kind: 'points' },
  overhangFaces: { color: '#3E8EF7', kind: 'faces' },
  belowFaces: { color: '#FF3344', kind: 'faces' },
  floatingFaces: { color: '#A86BFF', kind: 'faces' },
  intersectFaces: { color: '#C04DFF', kind: 'faces' },
  thinFaces: { color: '#FFC21A', kind: 'faces' },
}
/** The same marks in reds, for the Blood engine's look. */
const MARK_RED: Record<MarkKey, string> = {
  openEdges: '#FF3B3B',
  holeCenters: '#FF7A6B',
  nonManifoldEdges: '#D11F3A',
  flippedFaces: '#FF5C8A',
  degenerate: '#A3122A',
  overhangFaces: '#FF3B3B',
  belowFaces: '#FF7A6B',
  floatingFaces: '#D11F3A',
  intersectFaces: '#FF5C8A',
  thinFaces: '#FFB3A7',
}
export const markColor = (key: MarkKey, red: boolean) => (red ? MARK_RED[key] : MARK_STYLE[key].color)
/** Shown without being asked for: problems with the mesh itself. */
const DEFAULT_MARKS: MarkKey[] = ['openEdges', 'holeCenters', 'nonManifoldEdges', 'flippedFaces', 'degenerate']
/** Hole rings drawn when nothing is focused; the biggest holes come first. */
const DEFAULT_RINGS = 60

/** Problems small enough to need a ring around them to be found. */
const BEACON_MARKS = new Set<MarkKey>(['nonManifoldEdges', 'flippedFaces', 'degenerate'])

/** Centres of groups of nearby points (vertices within one `cell` of each other), most points first. */
function clusterCenters(data: Float32Array, cell: number, max: number) {
  const c = Math.max(cell, 1e-3)
  const cells = new Map<string, { x: number; y: number; z: number; n: number }>()
  for (let i = 0; i + 2 < data.length; i += 3) {
    const k = `${Math.floor(data[i]! / c)},${Math.floor(data[i + 1]! / c)},${Math.floor(data[i + 2]! / c)}`
    const g = cells.get(k)
    if (g) {
      g.x += data[i]!
      g.y += data[i + 1]!
      g.z += data[i + 2]!
      g.n++
    } else cells.set(k, { x: data[i]!, y: data[i + 1]!, z: data[i + 2]!, n: 1 })
  }
  // Neighbouring cells split one spot in two; fold anything within a cell of a kept centre into it.
  const out: { p: THREE.Vector3; n: number }[] = []
  for (const g of [...cells.values()].sort((a, b) => b.n - a.n)) {
    const p = new THREE.Vector3(g.x / g.n, g.y / g.n, g.z / g.n)
    const near = out.find((o) => o.p.distanceTo(p) < c * 1.5)
    if (near) {
      near.p.multiplyScalar(near.n).addScaledVector(p, g.n).divideScalar(near.n + g.n)
      near.n += g.n
    } else if (out.length < max) out.push({ p, n: g.n })
  }
  return out.map((o) => o.p)
}

let ringTexture: THREE.Texture | null = null
function getRingTexture() {
  if (ringTexture) return ringTexture
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const g = c.getContext('2d')!
  g.strokeStyle = '#fff'
  g.lineWidth = 6
  g.beginPath()
  g.arc(32, 32, 26, 0, Math.PI * 2)
  g.stroke()
  ringTexture = new THREE.CanvasTexture(c)
  return ringTexture
}

/** Whether all three corners of each triangle (of a good sample) have the same normal. */
function isFlat(n: THREE.BufferAttribute): boolean {
  const tris = Math.floor(n.count / 3)
  const step = Math.max(1, Math.floor(tris / 2000))
  for (let t = 0; t < tris; t += step)
    for (let k = 1; k < 3; k++) if (Math.abs(n.getX(t * 3) - n.getX(t * 3 + k)) + Math.abs(n.getY(t * 3) - n.getY(t * 3 + k)) + Math.abs(n.getZ(t * 3) - n.getZ(t * 3 + k)) > 1e-3) return false
  return true
}

/** How sharp the view is drawn while it moves, full first. */
const MOVE_SCALE = [1, 0.75]
/** Triangles on show from which a plate counts as heavy, and the smallest mesh to be packed for drawing. */
const HEAVY = 1_500_000
/** Packing takes some memory while it runs; beyond this many triangles in one mesh it is left out. */
const MOST = 12_000_000
/** Frames slower than this (ms) while moving, even packed: the light copy takes over until it stops. */
const TOO_SLOW = 45
/** Triangles in a light copy: close to the full picture at the size of a screen. */
const LIGHT = 1_200_000
const LIGHT_FROM = 60_000
const HOLDS = ['pointerdown', 'pointerup', 'pointercancel'] as const
const WAKERS = ['pointerdown', 'pointerup', 'click', 'wheel', 'keydown', 'keyup', 'input', 'change', 'drop'] as const

/** Owns the WebGL canvas, cameras, controls, the build plate and the active model. */
export class Viewer {
  readonly renderer: THREE.WebGLRenderer
  readonly scene = new THREE.Scene()
  private persp = new THREE.PerspectiveCamera(40, 1, 0.1, 50000)
  private ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, -50000, 50000)
  private camera: THREE.PerspectiveCamera | THREE.OrthographicCamera = this.persp
  private controls: OrbitControls
  /** Free tumbling for the support view: drag past the top or bottom to turn the print upside down. */
  private tumble: TrackballControls
  private tumbling = false
  private navOn = true
  private gizmo: TransformControls
  private bed = new THREE.Group()
  private neon = new THREE.Group()
  private accent = new THREE.Color('#F5C400')
  /** Problem marks in reds only (the Blood engine's look). */
  redMarks = false
  private bboxHelper = new THREE.Box3Helper(new THREE.Box3(), new THREE.Color('#F5C400'))
  private composer: EffectComposer
  private renderPass: RenderPass
  private bloom: UnrealBloomPass
  private model: THREE.Object3D | null = null
  private tool: Tool = 'move'
  private orthoHalf = 150
  private raf = 0
  /** Something may have changed: draw every frame until then (performance.now time). */
  private awakeUntil = 0
  private lastDraw = 0
  /** The camera as last drawn, to tell when the view moves. */
  private seenCamera = new Float64Array(9)
  /** When the view last moved, and how long a frame has been taking while it does. */
  private movedAt = -1e9
  private movedFrames = 0
  private frameMs = 0
  /** Sharpness while the view moves, as a step down MOVE_SCALE; picked by how fast this PC draws. */
  private moveStep = 0
  /** What a frame took one step up, to see whether stepping down helped. */
  private stepFrom = 0
  private stepLocked = false
  private scaleNow = 1
  /** The view is being turned or zoomed, small pauses included. */
  private turning = false
  /** It just stopped: draw it in full at once. */
  private settled = false
  /** So many triangles on show that drawing them all takes long. */
  private heavy = false
  private lights = new Map<THREE.BufferGeometry, { of: THREE.BufferAttribute; version: number; geo: THREE.BufferGeometry }>()
  private lightJob = 0
  private packed = new Map<THREE.BufferGeometry, { of: THREE.BufferAttribute; version: number; geo: THREE.BufferGeometry | null; flat: boolean }>()
  private packing: Worker | null = null
  /** This PC can't turn what is on show smoothly in full, even packed. */
  private slow = false
  private disposed = false
  /** A mouse button is down. */
  private held = false
  private holding = (e: PointerEvent) => {
    this.held = e.type === 'pointerdown'
  }
  private ro: ResizeObserver
  private showBBox = true
  private bedW = 256
  private bedD = 256
  private preview: THREE.Group | null = null
  private pvLayers: THREE.LineSegments | null = null
  private pvTop: THREE.LineSegments | null = null
  private pvTravel: THREE.LineSegments | null = null
  private pvData: GcodePreview | null = null
  private pvLayer = 0
  /** Playback: how far along the extrusion path the nozzle is, as segment index plus fraction. */
  private pvSeg = 0
  private pvFrac = 0
  /** Playback through travel moves: next travel index, and how far along it the nozzle is. */
  private pvTr = 0
  private pvTFrac = 0
  private pvColor: THREE.BufferAttribute | null = null
  /** Per-vertex feature colours, kept so another colour mode can be switched back. */
  private pvFeatureColors: Float32Array | null = null
  private pvPlaying = false
  /** Nozzle speed along the path while playing, mm/s. */
  private pvSpeed = 60
  private pvLast = 0
  private pvReported = 0
  private ghost: THREE.Group | null = null
  /** Called while playing (and when it stops): current layer (from 1), share done (0–1), still playing. */
  onPreviewProgress: ((layer: number, done: number, playing: boolean) => void) | null = null
  /** Problem highlights, drawn in the space the check measured and moved along with the model. */
  private marks = new THREE.Group()
  /** Problem marks whose brightness follows the zoom: `far` away and `close` up. */
  private markGlow: { mat: THREE.Material & { color: THREE.Color }; color: THREE.Color; far: number; close: number }[] = []
  /** The marked model's extent, in the marks' own space. */
  private markBall = new THREE.Sphere()
  /** Hole rings live in world space so they keep their screen size. */
  private rings = new THREE.Group()
  private ringCenters: THREE.Vector3[] = []
  private markAtInv = new THREE.Matrix4()
  private markPulse: { mat: THREE.Material & { opacity: number }; base: number }[] = []
  private markFocused = false
  /** Resin islands: rings in slice space, carried along with the model like the problem marks. */
  private islands = new THREE.Group()
  /** Hand-placed points (resin supports and drain holes), in world coordinates. */
  private pins = new THREE.Group()
  /** Support preview: the supports plus raised stand-ins of the model's meshes. */
  private supportView: THREE.Group | null = null
  /** What a setting under the pointer changes, lit up (see setHighlight). */
  private highlight: THREE.Object3D | null = null
  /** The support triangles on show, and how far the stand-ins were raised (for highlights). */
  private supportTris: Float32Array | null = null
  private supportShift = 0
  private islandCenters: THREE.Vector3[] = []
  private islandAtInv = new THREE.Matrix4()
  private islandFocus = -1

  /** Fired while dragging the gizmo (`live`) and once when a drag ends. */
  onTransform: ((live: boolean) => void) | null = null
  /** Fired once when a gizmo drag starts, before anything moves (for Undo). */
  onTransformStart: (() => void) | null = null
  /** A handle was clicked without moving anything. */
  onTransformCancel: (() => void) | null = null
  private dragFrom = new THREE.Matrix4()
  /** Scale drags keep proportions: any handle scales all three axes together. */
  uniformScale = true
  private scaleAtStart = new THREE.Vector3(1, 1, 1)
  /** Fired when a click lands on one of the model's parts (a direct child of the model). */
  onPick: ((part: THREE.Object3D) => void) | null = null
  /** The part the gizmo and bounding box follow: the model itself, or one part on a shared plate. */
  private target: THREE.Object3D | null = null
  private downAt: { x: number; y: number } | null = null
  /** Paint and measure tools: pointer events on the model's surface (dragging there doesn't orbit). */
  onSurface: ((kind: 'down' | 'move' | 'up' | 'hover', hit: SurfaceHit | null, e: PointerEvent) => void) | null = null
  private surfDrag = false
  private overlay: THREE.Mesh | null = null
  private brush: THREE.Mesh | null = null
  private measureView: THREE.Group | null = null

  constructor(private container: HTMLElement) {
    // No smoothing here: the composer's own target does it, and doing both cost time for nothing.
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.localClippingEnabled = true
    container.appendChild(this.renderer.domElement)

    this.scene.background = new THREE.Color('#0D0F13')
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x2a2e34, 1.4))
    const key = new THREE.DirectionalLight(0xffffff, 2.2)
    key.position.set(180, -240, 320)
    const fill = new THREE.DirectionalLight(0xdfe6ff, 0.7)
    fill.position.set(-260, 200, 120)
    const rim = new THREE.DirectionalLight(0xffffff, 0.5)
    rim.position.set(0, 300, -120)
    this.scene.add(key, fill, rim)

    this.buildBed()
    ;(this.bboxHelper.material as THREE.LineBasicMaterial).toneMapped = false
    this.bboxHelper.visible = false
    this.scene.add(this.bboxHelper)

    for (const cam of [this.persp, this.ortho]) cam.up.set(0, 0, 1)
    this.persp.position.set(260, -330, 250)

    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.12
    // The view always turns about the middle of the plate: no panning, so the plate can't be lost.
    this.controls.enablePan = false
    this.controls.target.set(0, 0, 20)
    this.tumble = new TrackballControls(this.camera, this.renderer.domElement)
    // Both share one target, so switching between them never jumps.
    this.tumble.target = this.controls.target
    this.tumble.rotateSpeed = 3
    this.tumble.zoomSpeed = 1.2
    this.tumble.noPan = true
    this.tumble.dynamicDampingFactor = 0.15
    this.tumble.keys = ['', '', '']
    this.tumble.enabled = false

    this.gizmo = new TransformControls(this.camera, this.renderer.domElement)
    this.gizmo.setSize(0.85)
    this.gizmo.addEventListener('dragging-changed', (e) => {
      this.setNav(!e.value)
      if (e.value) {
        this.onTransformStart?.()
        if (this.target) {
          this.scaleAtStart.copy(this.target.scale)
          this.target.updateMatrix()
          this.dragFrom.copy(this.target.matrix)
        }
      }
      if (!e.value) {
        this.updateBBox()
        this.target?.updateMatrix()
        // Only clicked: the model is where it was, so nothing made for it is out of date.
        if (this.target?.matrix.equals(this.dragFrom)) this.onTransformCancel?.()
        else this.onTransform?.(false)
      }
    })
    this.gizmo.addEventListener('objectChange', () => {
      // Uniform scaling: follow whichever axis the drag changed most, on all three axes.
      if (this.uniformScale && this.gizmo.mode === 'scale' && this.gizmo.dragging && this.target) {
        const s0 = this.scaleAtStart
        const s = this.target.scale
        const ratios = [s.x / s0.x, s.y / s0.y, s.z / s0.z].filter(Number.isFinite)
        const f = ratios.reduce((a, b) => (Math.abs(b - 1) > Math.abs(a - 1) ? b : a), 1)
        if (f > 0) s.set(s0.x * f, s0.y * f, s0.z * f)
      }
      this.updateBBox(false)
      this.onTransform?.(true)
    })
    this.scene.add(this.gizmo.getHelper())
    // A click (not a drag) on a part selects it.
    const canvas = this.renderer.domElement
    canvas.addEventListener('pointerdown', (e) => {
      this.downAt = e.button === 0 && !this.gizmo.axis ? { x: e.clientX, y: e.clientY } : null
    })
    // Surface tools see the press first: on the model it paints or measures instead of orbiting.
    canvas.addEventListener(
      'pointerdown',
      (e) => {
        if (!this.surfaceTool() || e.button !== 0 || this.preview?.visible) return
        const hit = this.surfaceHit(e.clientX, e.clientY)
        if (!hit) return
        this.setNav(false)
        this.surfDrag = true
        canvas.setPointerCapture(e.pointerId)
        this.onSurface?.('down', hit, e)
      },
      { capture: true },
    )
    canvas.addEventListener('pointermove', (e) => {
      if (!this.surfaceTool() || this.preview?.visible) return
      const hit = this.surfaceHit(e.clientX, e.clientY)
      this.onSurface?.(this.surfDrag ? 'move' : 'hover', hit, e)
    })
    const endDrag = (e: PointerEvent) => {
      if (!this.surfDrag) return
      this.surfDrag = false
      this.setNav(true)
      this.onSurface?.('up', null, e)
    }
    canvas.addEventListener('pointerup', endDrag)
    canvas.addEventListener('pointercancel', endDrag)
    canvas.addEventListener('pointerleave', (e) => {
      if (!this.surfDrag && this.surfaceTool()) this.onSurface?.('hover', null, e)
    })
    canvas.addEventListener('pointerup', (e) => {
      const at = this.downAt
      this.downAt = null
      if (!at || Math.hypot(e.clientX - at.x, e.clientY - at.y) > 4 || !this.model || !this.onPick) return
      const part = this.pick(e.clientX, e.clientY)
      if (part) this.onPick(part)
    })
    this.marks.matrixAutoUpdate = false
    this.scene.add(this.marks, this.rings, this.islands, this.pins, this.holes)

    // Neon glow: only colours pushed above 1.0 (the HDR neon lines) bloom; the model does not.
    // Its own multisampled target: the renderer's antialias does not reach post-processing, and
    // without it thin lines crawl and flicker as the view moves.
    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 })
    this.composer = new EffectComposer(this.renderer, target)
    this.renderPass = new RenderPass(this.scene, this.camera)
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.52, 0.55, 1.0)
    // The glow keeps its size whatever the sharpness, so its width never jumps.
    const glowSize = this.bloom.setSize.bind(this.bloom)
    this.bloom.setSize = (w, h) => glowSize(Math.round(w / this.scaleNow), Math.round(h / this.scaleNow))
    this.composer.addPass(this.renderPass)
    this.composer.addPass(this.bloom)
    this.composer.addPass(new OutputPass())
    this.setAccent('#F5C400')

    // Anything done with the mouse or keyboard may change what is shown.
    for (const type of WAKERS) window.addEventListener(type, this.wake, { capture: true, passive: true })
    canvas.addEventListener('pointermove', this.hover, { passive: true })
    this.gizmo.addEventListener('axis-changed', this.wake)
    for (const type of HOLDS) window.addEventListener(type, this.holding, { capture: true, passive: true })
    this.ro = new ResizeObserver(() => {
      this.resize()
      // Resizing clears the picture; draw it again before it is shown.
      this.draw()
    })
    this.ro.observe(container)
    this.resize()
    this.loop()
  }

  private buildBed() {
    for (const child of [...this.bed.children]) {
      if (child === this.neon) continue
      this.bed.remove(child)
      disposeObject(child)
    }
    const plate = new THREE.Mesh(
      new THREE.PlaneGeometry(this.bedW, this.bedD),
      new THREE.MeshStandardMaterial({ color: '#14171C', roughness: 0.95, metalness: 0, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 4 }),
    )
    plate.position.z = -0.05
    plate.renderOrder = -1
    const minor = new THREE.LineSegments(gridLines(this.bedW, this.bedD, 10, 0.01), new THREE.LineBasicMaterial({ color: '#1F232A', depthWrite: false }))
    // Axis lines from the plate's front-left corner: X red, Y green, Z blue.
    const axes = new THREE.AxesHelper(36)
    axes.position.set(-this.bedW / 2, -this.bedD / 2, 0.02)
    ;(axes.material as THREE.LineBasicMaterial).depthWrite = false
    // A little over full brightness, so the bloom gives the axis lines a soft glow too.
    ;(axes.material as THREE.LineBasicMaterial).toneMapped = false
    axes.renderOrder = 2
    const colors = axes.geometry.getAttribute('color') as THREE.BufferAttribute
    const palette = ['#E5484D', '#E5484D', '#46A758', '#46A758', '#3E8EF7', '#3E8EF7'].map((c) => new THREE.Color(c).multiplyScalar(1.5))
    palette.forEach((c, i) => colors.setXYZ(i, c.r, c.g, c.b))
    this.bed.add(plate, minor, axes)
    if (!this.neon.parent) this.bed.add(this.neon)
    if (!this.bed.parent) this.scene.add(this.bed)
  }

  /** Resizes the build plate to a printer's bed (mm). */
  setBedSize(w: number, d: number) {
    this.wake()
    if (!(w > 10 && d > 10) || (w === this.bedW && d === this.bedD)) return
    this.bedW = w
    this.bedD = d
    this.buildBed()
    this.setAccent(`#${this.accent.getHexString()}`)
  }

  /** Rebuilds the glowing plate outline and major grid in the current accent colour. */
  setAccent(hex: string) {
    this.wake()
    this.accent.set(hex)
    for (const child of [...this.neon.children]) {
      this.neon.remove(child)
      const line = child as THREE.LineSegments
      line.geometry.dispose()
      ;(line.material as THREE.Material).dispose()
    }
    const major = new THREE.LineSegments(
      gridLines(this.bedW, this.bedD, 50, 0.02),
      new THREE.LineBasicMaterial({ color: this.accent, transparent: true, opacity: 0.36, depthWrite: false }),
    )
    // Plate edge drawn in HDR so the bloom pass makes it glow like a neon tube.
    const hw = this.bedW / 2
    const hd = this.bedD / 2
    const edge = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-hw, -hd, 0.03),
        new THREE.Vector3(hw, -hd, 0.03),
        new THREE.Vector3(hw, hd, 0.03),
        new THREE.Vector3(-hw, hd, 0.03),
      ]),
      new THREE.LineBasicMaterial({ color: this.accent.clone().multiplyScalar(2.6), toneMapped: false, depthWrite: false }),
    )
    major.renderOrder = 1
    edge.renderOrder = 3
    this.neon.add(major, edge)
    ;(this.bboxHelper.material as THREE.LineBasicMaterial).color.copy(this.accent).multiplyScalar(1.5)
  }

  private pixelRatio() {
    return Math.min(window.devicePixelRatio, 2)
  }

  /**
   * Draws the scene at this share of full sharpness. Only the picture behind the canvas changes size:
   * resizing the canvas itself empties it, and on a big plate the view then blinks until the next
   * frame is ready.
   */
  private setScale(scale: number) {
    if (scale === this.scaleNow) return
    this.scaleNow = scale
    this.composer.setPixelRatio(this.pixelRatio() * scale)
    // Dots are sized in pixels of the canvas, so they would grow as the picture shrinks.
    this.scene.traverse((o) => {
      const m = (o as THREE.Points).isPoints ? ((o as THREE.Points).material as THREE.PointsMaterial) : null
      if (m && !m.sizeAttenuation) m.size = (m.userData.size ??= m.size) * scale
    })
    this.wake()
  }

  /** Draws every frame for the next moment, because something changed or is about to. */
  private wake = () => {
    this.awakeUntil = performance.now() + 500
  }

  /** The pointer passes over the view; that only shows with a brush, or on the handles. */
  private hover = (e: PointerEvent) => {
    if (!this.heavy || e.buttons || this.surfaceTool()) this.wake()
  }

  /** What is on show changed, so how fast it draws has to be learned again. */
  private relearn() {
    this.wake()
    this.moveStep = 0
    this.stepLocked = false
    this.slow = false
    this.movedFrames = 0
  }

  private resize() {
    const w = Math.max(1, this.container.clientWidth)
    const h = Math.max(1, this.container.clientHeight)
    this.renderer.setPixelRatio(this.pixelRatio())
    this.renderer.setSize(w, h, false)
    this.renderer.domElement.style.width = '100%'
    this.renderer.domElement.style.height = '100%'
    this.composer?.setSize(w, h)
    this.composer?.setPixelRatio(this.pixelRatio() * this.scaleNow)
    this.persp.aspect = w / h
    this.persp.updateProjectionMatrix()
    this.applyOrthoFrustum()
    this.tumble?.handleResize()
    this.wake()
  }

  private applyOrthoFrustum() {
    const aspect = this.persp.aspect
    this.ortho.left = -this.orthoHalf * aspect
    this.ortho.right = this.orthoHalf * aspect
    this.ortho.top = this.orthoHalf
    this.ortho.bottom = -this.orthoHalf
    this.ortho.updateProjectionMatrix()
  }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop)
    const now = performance.now()
    ;(this.tumbling ? this.tumble : this.controls).update()
    this.stepSweep(now)
    const moved = this.cameraMoved()
    this.pace(moved > 6e-4, now)
    const light = !!this.sweep || this.gizmo.dragging || (this.turning && !this.surfDrag)
    // Nothing moving: draw only often enough for the pulsing marks, else twice a second in case
    // something changed without saying so. Leaves the graphics card free for everything else.
    const live = moved > 0 || now < this.awakeUntil || this.pvPlaying || !!this.sweep || this.gizmo.dragging || this.surfDrag
    const pulsing = this.markPulse.length > 0 || this.islandCenters.length > 0
    // A heavy plate standing still is drawn in full, which takes long, so less often.
    const rest = this.heavy ? (pulsing || live ? 120 : 2000) : pulsing ? 45 : 500
    if ((!live || (this.heavy && !light && !this.surfDrag && !this.pvPlaying && !this.settled)) && now - this.lastDraw < rest) return
    this.settled = false
    this.lastDraw = now
    this.fitDepthRange()
    this.updateMarks()
    this.updateIslands()
    this.stepPlayback()
    this.prepare()
    this.draw(light && this.heavy && this.slow)
  }

  /** Meshes on show that are worth a light copy. */
  private bigMeshes() {
    const list: THREE.Mesh<THREE.BufferGeometry>[] = []
    let total = 0
    this.scene.traverseVisible((o) => {
      const m = o as THREE.Mesh<THREE.BufferGeometry>
      if (!m.isMesh || !m.layers.test(this.camera.layers)) return
      const g = m.geometry
      const n = (g.index?.count ?? g.getAttribute('position')?.count ?? 0) / 3
      total += n
      if (n < LIGHT_FROM || Array.isArray(m.material) || g.getAttribute('color') || m === this.overlay) return
      const p = g.getAttribute('position')
      if ((p as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute || p.itemSize !== 3) return
      list.push(m)
    })
    this.heavy = total > HEAVY
    return list
  }

  /** The light copy of `g`, or null while there is none for its shape as it is now. */
  private lightOf(g: THREE.BufferGeometry) {
    const l = this.lights.get(g)
    return l && l.of === g.getAttribute('position') && l.version === l.of.version ? l.geo : null
  }

  /** The packed form of `g`: the full model, for a fraction of the drawing work. Null until it is made. */
  private packedOf(g: THREE.BufferGeometry) {
    const l = this.packed.get(g)
    return l && l.of === g.getAttribute('position') && l.version === l.of.version ? l : null
  }

  /** Packs the big meshes on show one by one, in the background; on slow graphics makes light copies too. */
  private prepare() {
    const big = this.bigMeshes()
    const shown = new Set(big.map((m) => m.geometry))
    for (const [g, l] of this.packed) {
      if (shown.has(g)) continue
      l.geo?.dispose()
      this.packed.delete(g)
    }
    if (!this.packing && !this.surfDrag) {
      const g = big.find((m) => !this.packedOf(m.geometry))?.geometry
      if (g) this.pack(g)
    }
    if (this.slow) this.prepareLight(big)
  }

  private pack(g: THREE.BufferGeometry) {
    const of = g.getAttribute('position') as THREE.BufferAttribute
    const version = of.version
    const done = (geo: THREE.BufferGeometry | null, flat: boolean) => {
      this.packing?.terminate()
      this.packing = null
      if (this.disposed || g.getAttribute('position') !== of || of.version !== version) return geo?.dispose()
      const old = this.packed.get(g)
      if (old) old.geo?.dispose()
      else
        g.addEventListener('dispose', () => {
          this.packed.get(g)?.geo?.dispose()
          this.packed.delete(g)
        })
      this.packed.set(g, { of, version, geo, flat })
      this.relearn()
    }
    // Already one point each, or too big to be worth the memory.
    if (g.index || of.count / 3 > MOST) return done(null, false)
    const n = g.getAttribute('normal') as THREE.BufferAttribute | undefined
    const flat = !n || isFlat(n)
    const w = new Worker(new URL('./packMesh.worker.ts', import.meta.url), { type: 'module' })
    this.packing = w
    w.onmessage = (m: MessageEvent<{ result?: PackedMesh }>) => {
      const r = m.data.result
      if (!r) return done(null, false)
      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.BufferAttribute(r.position, 3))
      if (r.normal) geo.setAttribute('normal', new THREE.BufferAttribute(r.normal, 3))
      geo.setIndex(new THREE.BufferAttribute(r.index, 1))
      done(geo, flat)
    }
    w.onerror = () => done(null, false)
    const position = new Float32Array(of.array)
    const normal = flat ? null : new Float32Array(n.array)
    w.postMessage({ position, normal }, normal ? [position.buffer, normal.buffer] : [position.buffer])
  }

  /** Makes the light copies a heavy plate still lacks, a little at a time. */
  private prepareLight(big: THREE.Mesh<THREE.BufferGeometry>[]) {
    if (this.lightJob) return
    const shown = new Set(big.map((m) => m.geometry))
    for (const [g, { geo }] of this.lights) {
      if (shown.has(g)) continue
      geo.dispose()
      this.lights.delete(g)
    }
    if (!this.heavy) return
    const g = big.find((m) => !this.lightOf(m.geometry))?.geometry
    if (!g) return
    const of = g.getAttribute('position') as THREE.BufferAttribute
    const version = of.version
    const job = lightMesh(of.array, g.index?.array ?? null, LIGHT)
    const step = () => {
      if (this.disposed) return
      // Edited meanwhile: start again from its new shape.
      if (g.getAttribute('position') !== of || of.version !== version) return void (this.lightJob = 0)
      const r = job.next()
      if (!r.done) return void (this.lightJob = window.setTimeout(step, 0))
      this.lightJob = 0
      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.BufferAttribute(r.value.position, 3))
      geo.setAttribute('normal', new THREE.BufferAttribute(r.value.normal, 3))
      geo.setIndex(new THREE.BufferAttribute(r.value.index, 1))
      const old = this.lights.get(g)
      if (old) old.geo.dispose()
      else
        g.addEventListener('dispose', () => {
          this.lights.get(g)?.geo.dispose()
          this.lights.delete(g)
        })
      this.lights.set(g, { of, version, geo })
      this.movedFrames = 0
      this.wake()
    }
    this.lightJob = window.setTimeout(step, 0)
  }

  /** Draws the packed meshes (or light copies) in place of the real ones, which everything else keeps using. */
  private draw(light = false) {
    const swapped: [THREE.Mesh, THREE.BufferGeometry][] = []
    for (const m of this.bigMeshes()) {
      const pack = this.packedOf(m.geometry)
      const geo = (light ? this.lightOf(m.geometry) : null) ?? pack?.geo
      if (!geo) continue
      // Flat triangles are shaded from their own slope: the same picture as their stored normals.
      if (pack?.flat && geo === pack.geo) {
        const mat = m.material as THREE.MeshStandardMaterial
        if (mat.flatShading === false) {
          mat.flatShading = true
          mat.userData.packedFlat = true
          mat.needsUpdate = true
        }
      } else if (pack && !pack.flat && (m.material as THREE.Material).userData.packedFlat) {
        // Its shape was changed for a smooth one since.
        const mat = m.material as THREE.MeshStandardMaterial
        mat.flatShading = false
        delete mat.userData.packedFlat
        mat.needsUpdate = true
      }
      swapped.push([m, m.geometry])
      m.geometry = geo
    }
    try {
      this.composer.render()
    } finally {
      for (const [m, g] of swapped) m.geometry = g
    }
  }

  /** How far the camera is from where it was last drawn, as a share of the view; 0 when it is as good as still. */
  private cameraMoved() {
    const e = this.camera.position
    const q = this.camera.quaternion
    const now = [e.x, e.y, e.z, q.x, q.y, q.z, q.w, this.camera.zoom, this.camera === this.ortho ? this.orthoHalf : 0]
    const far = Math.max(1, e.distanceTo(this.controls.target))
    let moved = 0
    for (let i = 0; i < now.length; i++) {
      moved = Math.max(moved, Math.abs(now[i]! - this.seenCamera[i]!) / (i < 3 ? far : i < 7 ? 1 : Math.max(1e-6, Math.abs(now[i]!))))
    }
    // The glide after a drag fades out slowly; its last crumbs are too small to see.
    if (moved < 1e-4) return 0
    this.seenCamera.set(now)
    return moved
  }

  /**
   * Keeps turning and zooming smooth on slower graphics: when frames take too long while the view
   * moves, it is drawn a little less sharp until it stops, then in full again.
   */
  private pace(moved: boolean, now: number) {
    if (!moved) {
      // Not between two nudges of one drag or wheel turn, or it would keep switching back and forth.
      if (!this.held && now - this.movedAt > 400) {
        this.movedFrames = 0
        this.setScale(1)
        if (this.turning) {
          this.turning = false
          this.settled = true
          this.wake()
        }
      }
      return
    }
    this.turning = true
    const dt = now - this.movedAt
    this.movedAt = now
    this.setScale(MOVE_SCALE[this.moveStep]!)
    // The first frames include getting going, so they don't count.
    if (dt > 400 || ++this.movedFrames < 5) return
    this.frameMs = this.movedFrames === 5 ? dt : this.frameMs * 0.85 + dt * 0.15
    if (this.stepLocked || this.movedFrames < 14) return
    if (this.stepFrom && this.frameMs > this.stepFrom * 0.9) {
      // Less sharp was no faster, so the pixels aren't what is slow: go back.
      this.moveStep--
      this.stepLocked = true
    } else if (this.heavy && !this.slow && this.frameMs > TOO_SLOW && !this.packing) {
      // All of it is too much for this PC: the light copy helps more than fewer pixels.
      this.slow = true
      this.movedFrames = 0
      return
    } else if (this.frameMs > 33 && this.moveStep < MOVE_SCALE.length - 1) {
      this.stepFrom = this.frameMs
      this.moveStep++
      this.movedFrames = 0
      return
    }
    this.stepFrom = 0
  }

  /**
   * Keeps the depth range proportional to how far the camera is, so depth stays precise near the
   * plate at any zoom (a fixed huge range makes surfaces close together flicker).
   */
  private fitDepthRange() {
    if (this.camera !== this.persp) return
    const d = this.persp.position.distanceTo(this.controls.target)
    const near = Math.max(0.05, d / 300)
    const far = Math.max(near * 10, d * 30, this.bedW * 6)
    if (Math.abs(near - this.persp.near) > near * 0.05 || Math.abs(far - this.persp.far) > far * 0.05) {
      this.persp.near = near
      this.persp.far = far
      this.persp.updateProjectionMatrix()
    }
  }

  /** Keeps highlights on the model as it moves, and pulses them. */
  private updateMarks() {
    const show = !!this.model?.visible && this.printedTo === null && (this.marks.children.length > 0 || this.rings.children.length > 0)
    this.marks.visible = this.rings.visible = show
    if (!show || !this.model) return
    this.marks.matrix.multiplyMatrices(this.model.matrixWorld, this.markAtInv)
    this.marks.matrixWorldNeedsUpdate = true
    const t = performance.now() / 1000
    const wave = 0.5 + 0.5 * Math.sin(t * (this.markFocused ? 5 : 2.5))
    for (const { mat, base } of this.markPulse) mat.opacity = base * (0.55 + 0.45 * wave)
    const scale = 0.045 * (this.markFocused ? 1 + 0.35 * wave : 1 + 0.15 * wave)
    // Glow only when there is room for it: close up a little, from far away none.
    const near = THREE.MathUtils.clamp(this.screenSize() / 0.8, 0, 1)
    for (const { mat, color, far, close } of this.markGlow) mat.color.copy(color).multiplyScalar(far + (close - far) * near)
    this.rings.children.forEach((sprite, i) => {
      sprite.position.copy(this.ringCenters[i]!).applyMatrix4(this.marks.matrix)
      sprite.scale.setScalar(scale)
    })
    this.thinRings(this.rings.children, 0.045)
  }

  /** The model's radius on screen, as a share of half the view's height. */
  private screenSize() {
    const c = this.markBall.center.clone().applyMatrix4(this.marks.matrix)
    if (this.camera === this.ortho) return (this.markBall.radius * this.ortho.zoom) / this.orthoHalf
    return this.markBall.radius / (Math.max(1e-3, this.persp.position.distanceTo(c)) * Math.tan(THREE.MathUtils.degToRad(this.persp.fov / 2)))
  }

  /**
   * Rings keep their size on screen, so zoomed out they pile up. Where one would cover another only
   * the first is drawn; zooming in brings the rest back.
   */
  private thinRings(rings: THREE.Object3D[], size: number, keep = -1) {
    const width = size / (this.camera === this.ortho ? this.orthoHalf / this.ortho.zoom : Math.tan(THREE.MathUtils.degToRad(this.persp.fov / 2)))
    const gap = width * width * 0.7
    const kept: number[] = []
    const p = new THREE.Vector3()
    const place = (r: THREE.Object3D, always: boolean) => {
      p.copy(r.position).project(this.camera)
      const x = p.x * this.persp.aspect
      let clear = true
      for (let k = 0; k < kept.length && clear; k += 2) clear = (kept[k]! - x) ** 2 + (kept[k + 1]! - p.y) ** 2 > gap
      r.visible = clear || always
      if (r.visible) kept.push(x, p.y)
    }
    if (rings[keep]) place(rings[keep]!, true)
    rings.forEach((r, i) => i !== keep && place(r, false))
  }

  /**
   * Highlights where the print check found problems. `at` is the model's transform when it was
   * checked. With `focus`, only that problem is drawn (pulsing), and `zoom` frames the camera on it.
   */
  setMarks(marks: PrintMarks | null, at: THREE.Matrix4 | null, focus: MarkKey | null, zoom = false) {
    this.wake()
    this.clearMarks()
    if (!marks || !at) return
    this.markAtInv.copy(at).invert()
    this.markFocused = !!focus
    const keys = focus ? (focus === 'openEdges' ? ['openEdges', 'holeCenters'] : [focus]) : DEFAULT_MARKS
    if (this.model) new THREE.Box3().setFromObject(this.model).getBoundingSphere(this.markBall)
    this.markBall.applyMatrix4(new THREE.Matrix4().multiplyMatrices(this.model?.matrixWorld ?? new THREE.Matrix4(), this.markAtInv).invert())
    const box = new THREE.Box3()
    for (const key of keys as MarkKey[]) {
      const data = marks[key]
      if (!data?.length) continue
      const style = MARK_STYLE[key]
      const color = new THREE.Color(markColor(key, this.redMarks))
      if (key === 'holeCenters') {
        const count = Math.min(data.length / 4, focus ? Infinity : DEFAULT_RINGS)
        for (let i = 0; i < count; i++) {
          const c = new THREE.Vector3(data[i * 4], data[i * 4 + 1], data[i * 4 + 2])
          this.addRing(c, color)
          const r = data[i * 4 + 3]!
          box.expandByPoint(c.clone().addScalar(r)).expandByPoint(c.clone().addScalar(-r))
        }
        continue
      }
      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.BufferAttribute(data, 3))
      geo.computeBoundingBox()
      box.union(geo.boundingBox!)
      // Small problems (a few faces or edges) are easy to miss: ring each cluster of them too.
      if (BEACON_MARKS.has(key) && this.model) {
        const size = new THREE.Box3().setFromObject(this.model).getSize(new THREE.Vector3()).length()
        for (const c of clusterCenters(data, size / 20, focus ? 300 : DEFAULT_RINGS)) this.addRing(c, color)
      }
      if (style.kind === 'faces') {
        const mat = new THREE.MeshBasicMaterial({
          color: color.clone().multiplyScalar(1.15),
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.7,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
          toneMapped: false,
        })
        const mesh = new THREE.Mesh(geo, mat)
        mesh.renderOrder = 10
        this.marks.add(mesh)
        this.markPulse.push({ mat, base: 0.7 })
        // Faint copy through the model so hidden areas still show.
        const ghostMat = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.2, depthTest: false, depthWrite: false, toneMapped: false })
        const ghost = new THREE.Mesh(geo, ghostMat)
        ghost.renderOrder = 9
        this.marks.add(ghost)
      } else if (style.kind === 'edges') {
        // Bright where visible, dim where the model hides it.
        const frontMat = new THREE.LineBasicMaterial({ color, toneMapped: false })
        this.markGlow.push({ mat: frontMat, color: color.clone(), far: 0.95, close: 1.6 })
        const front = new THREE.LineSegments(geo, frontMat)
        const backMat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.4, depthTest: false, toneMapped: false })
        const back = new THREE.LineSegments(geo, backMat)
        front.renderOrder = 11
        back.renderOrder = 11
        this.marks.add(back, front)
        this.markPulse.push({ mat: backMat, base: 0.4 })
      } else {
        const mat = new THREE.PointsMaterial({
          color: color.clone().multiplyScalar(1.2),
          // Hundreds of big dots would hide the whole model: they only show full size when asked for.
          size: !focus && data.length > 600 ? 2.5 : 7,
          sizeAttenuation: false,
          depthTest: !focus && data.length > 600,
          transparent: true,
          toneMapped: false,
        })
        const pts = new THREE.Points(geo, mat)
        pts.renderOrder = 12
        this.marks.add(pts)
        this.markPulse.push({ mat, base: 1 })
      }
    }
    this.updateMarks()
    if (zoom && this.model && !box.isEmpty()) {
      // Bring the box into world space as the model sits now, then frame it from the current angle.
      const m = new THREE.Matrix4().multiplyMatrices(this.model.matrixWorld, this.markAtInv)
      const sphere = box.applyMatrix4(m).getBoundingSphere(new THREE.Sphere())
      sphere.radius = Math.max(sphere.radius * 1.4, 3)
      // Overhangs and parts below the plate face down: look up at them from underneath.
      const fromBelow = focus === 'overhangFaces' || focus === 'belowFaces'
      const dir = fromBelow ? new THREE.Vector3(1, -1.25, -0.8).normalize() : this.camera.position.clone().sub(this.controls.target).normalize()
      this.frame(dir, sphere)
    }
  }

  private updateIslands() {
    const show = !!this.model?.visible && this.islandCenters.length > 0
    this.islands.visible = show
    if (!show || !this.model) return
    const m = new THREE.Matrix4().multiplyMatrices(this.model.matrixWorld, this.islandAtInv)
    const wave = 0.5 + 0.5 * Math.sin((performance.now() / 1000) * 4)
    this.islands.children.forEach((o, i) => {
      const sprite = o as THREE.Sprite
      sprite.position.copy(this.islandCenters[i]!).applyMatrix4(m)
      const focused = i === this.islandFocus
      sprite.scale.setScalar(focused ? 0.06 * (1 + 0.35 * wave) : 0.035)
      sprite.material.opacity = this.islandFocus < 0 || focused ? 0.6 + 0.4 * wave : 0.35
    })
    this.thinRings(this.islands.children, 0.035, this.islandFocus)
  }

  /**
   * Rings where a resin slice found islands (spots that start in mid-air). `at` is the model's
   * transform when it was sliced. With `focus`, that island pulses and the camera frames it.
   */
  setIslands(points: { x: number; y: number; z: number; r: number }[] | null, at: THREE.Matrix4 | null, focus = -1) {
    this.wake()
    for (const child of [...this.islands.children]) {
      this.islands.remove(child)
      ;((child as THREE.Sprite).material as THREE.Material).dispose()
    }
    this.islandCenters = []
    this.islandFocus = focus
    if (!points?.length || !at) return
    this.islandAtInv.copy(at).invert()
    const color = new THREE.Color('#ff3df2').multiplyScalar(1.2)
    for (const p of points) {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: getRingTexture(), color, sizeAttenuation: false, depthTest: false, transparent: true, toneMapped: false }),
      )
      sprite.renderOrder = 13
      this.islands.add(sprite)
      this.islandCenters.push(new THREE.Vector3(p.x, p.y, p.z))
    }
    this.updateIslands()
    const f = points[focus]
    if (f && this.model) {
      const m = new THREE.Matrix4().multiplyMatrices(this.model.matrixWorld, this.islandAtInv)
      const c = new THREE.Vector3(f.x, f.y, f.z).applyMatrix4(m)
      // Islands hang from nothing: look at them from below, where the problem shows.
      this.frame(new THREE.Vector3(1, -1.25, -0.6).normalize(), new THREE.Sphere(c, Math.max(f.r * 4, 14)))
    }
  }

  /** Rings at hand-placed points (world coordinates), each in its own colour. */
  setPins(points: { x: number; y: number; z: number; color: string; big?: boolean }[]) {
    this.wake()
    for (const child of [...this.pins.children]) {
      this.pins.remove(child)
      if ((child as THREE.Points).isPoints) (child as THREE.Points).geometry.dispose()
      ;((child as THREE.Sprite).material as THREE.Material).dispose()
    }
    // Small pins share one object per colour, so thousands of supports stay quick.
    const small = new Map<string, number[]>()
    for (const p of points) {
      if (!p.big) {
        const list = small.get(p.color)
        if (list) list.push(p.x, p.y, p.z)
        else small.set(p.color, [p.x, p.y, p.z])
        continue
      }
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: getRingTexture(), color: new THREE.Color(p.color).multiplyScalar(2.2), sizeAttenuation: false, depthTest: false, transparent: true, toneMapped: false }),
      )
      sprite.position.set(p.x, p.y, p.z)
      sprite.scale.setScalar(0.05)
      sprite.renderOrder = 14
      this.pins.add(sprite)
    }
    for (const [color, xyz] of small) {
      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3))
      const mat = new THREE.PointsMaterial({ map: getRingTexture(), color: new THREE.Color(color).multiplyScalar(2.2), size: 15, sizeAttenuation: false, depthTest: false, transparent: true, toneMapped: false })
      const dots = new THREE.Points(geo, mat)
      dots.renderOrder = 14
      dots.frustumCulled = false
      this.pins.add(dots)
    }
  }

  private addRing(center: THREE.Vector3, color: THREE.Color) {
    const mat = new THREE.SpriteMaterial({
      map: getRingTexture(),
      color: color.clone(),
      sizeAttenuation: false,
      depthTest: false,
      transparent: true,
      toneMapped: false,
    })
    this.markGlow.push({ mat, color: color.clone(), far: 0.95, close: 1.25 })
    const sprite = new THREE.Sprite(mat)
    sprite.renderOrder = 12
    this.rings.add(sprite)
    this.ringCenters.push(center)
    this.markPulse.push({ mat, base: 1 })
  }

  private clearMarks() {
    for (const group of [this.marks, this.rings]) {
      for (const child of [...group.children]) {
        group.remove(child)
        const o = child as THREE.Mesh
        // Front and back passes share one geometry; disposing twice is harmless.
        o.geometry?.dispose()
        ;(o.material as THREE.Material).dispose()
      }
    }
    this.ringCenters = []
    this.markPulse = []
    this.markGlow = []
    this.markFocused = false
  }

  /**
   * Shows supports under the model as it will print: raised by `lift` above the plate. The real
   * model is hidden meanwhile and stand-ins (sharing its geometry) are drawn raised.
   */
  setSupports(triangles: Float32Array | null, lift = 0) {
    this.relearn()
    if (this.supportView) {
      this.scene.remove(this.supportView)
      for (const o of this.supportView.children) if (o.userData.own) (o as THREE.Mesh).geometry.dispose()
      this.supportView = null
      this.placeHoles()
      if (this.model) this.model.visible = true
      this.setTumble(false)
      this.supportTris = null
      this.setHighlight(null)
      this.attachGizmo()
    }
    if (!triangles?.length || !this.model) {
      this.updateBBox()
      return
    }
    this.model.updateMatrixWorld(true)
    const box = new THREE.Box3().setFromObject(this.model, true)
    const dz = lift - box.min.z
    const g = new THREE.Group()
    const shift = new THREE.Matrix4().makeTranslation(0, 0, dz)
    this.supportTris = triangles
    this.supportShift = dz
    this.supportLift = lift
    this.model.traverse((o) => {
      const m = o as THREE.Mesh
      if (!m.isMesh || !m.visible) return
      const copy = new THREE.Mesh(m.geometry, m.material)
      copy.matrixAutoUpdate = false
      copy.matrix.multiplyMatrices(shift, m.matrixWorld)
      g.add(copy)
    })
    const flat = new THREE.BufferGeometry()
    flat.setAttribute('position', new THREE.BufferAttribute(triangles, 3))
    // Smooth shading over the curves, crisp edges where faces meet at a real corner (raft rim, tip ends).
    const geom = toCreasedNormals(flat, (40 * Math.PI) / 180)
    flat.dispose()
    const sup = new THREE.Mesh(geom, new THREE.MeshStandardMaterial({ color: 0x9fb3c8, roughness: 0.55, metalness: 0.05 }))
    sup.userData.own = true
    g.add(sup)
    // The real model is hidden behind its raised stand-ins: nothing may grab and move it unseen,
    // and its outline (where it stood before the lift) goes too. The raft stands on the usual bed,
    // which is drawn behind anything at the same height, so the two never flicker.
    this.model.visible = false
    this.supportView = g
    this.gizmo.detach()
    this.updateBBox()
    this.scene.add(g)
    this.placeHoles()
    this.setTumble(true)
    this.showPrinted()
  }

  /**
   * Lights up what a setting changes, while the pointer is on it: the support tips (points in
   * model coordinates: x, y, z, size), the raft (triangles up to `top` mm), the supports above it,
   * or the faces flatter than `angle`° that would get supports. Null clears it.
   */
  setHighlight(h: { kind: 'tips'; points: Float32Array } | { kind: 'raft'; top: number } | { kind: 'supports'; above: number } | { kind: 'overhang'; angle: number } | null) {
    this.wake()
    if (this.highlight) {
      this.scene.remove(this.highlight)
      disposeObject(this.highlight)
      this.highlight = null
    }
    if (!h) return
    const glow = this.accent.clone().multiplyScalar(1.6)
    const fill = () => new THREE.MeshBasicMaterial({ color: glow, transparent: true, opacity: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, side: THREE.DoubleSide, toneMapped: false })
    let obj: THREE.Object3D | null = null
    if (h.kind === 'tips') {
      if (!this.supportView || !h.points.length) return
      const xyz = new Float32Array((h.points.length / 4) * 3)
      for (let i = 0, j = 0; i < h.points.length; i += 4, j += 3) {
        xyz[j] = h.points[i]!
        xyz[j + 1] = h.points[i + 1]!
        xyz[j + 2] = h.points[i + 2]! + this.supportShift
      }
      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.BufferAttribute(xyz, 3))
      obj = new THREE.Points(geo, new THREE.PointsMaterial({ map: getRingTexture(), color: glow, size: 18, sizeAttenuation: false, depthTest: false, transparent: true, toneMapped: false }))
      obj.renderOrder = 15
    } else if (h.kind === 'raft' || h.kind === 'supports') {
      const t = this.supportTris
      if (!t || !this.supportView) return
      const out: number[] = []
      for (let i = 0; i < t.length; i += 9) {
        const lo = Math.min(t[i + 2]!, t[i + 5]!, t[i + 8]!)
        const hi = Math.max(t[i + 2]!, t[i + 5]!, t[i + 8]!)
        const keep = h.kind === 'raft' ? hi <= h.top + 0.02 : lo >= h.above - 0.02
        if (keep) for (let k = 0; k < 9; k++) out.push(t[i + k]!)
      }
      if (!out.length) return
      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.Float32BufferAttribute(out, 3))
      obj = new THREE.Mesh(geo, fill())
      obj.renderOrder = 5
    } else {
      // Faces that face down and are flatter than the angle (from the horizontal) need holding up.
      const root = this.supportView ?? this.model
      if (!root) return
      root.updateMatrixWorld(true)
      const limit = -Math.cos(THREE.MathUtils.degToRad(h.angle))
      const floor = this.supportView ? -Infinity : new THREE.Box3().setFromObject(root, true).min.z + 0.05
      const out: number[] = []
      const a = new THREE.Vector3()
      const b = new THREE.Vector3()
      const c = new THREE.Vector3()
      const n = new THREE.Vector3()
      const e = new THREE.Vector3()
      root.traverse((o) => {
        const m = o as THREE.Mesh
        if (!m.isMesh || o.userData.own || !m.geometry?.getAttribute('position')) return
        const pos = m.geometry.getAttribute('position')
        const idx = m.geometry.getIndex()
        const count = idx ? idx.count : pos.count
        for (let i = 0; i + 2 < count && out.length < 3_600_000; i += 3) {
          const ia = idx ? idx.getX(i) : i
          const ib = idx ? idx.getX(i + 1) : i + 1
          const ic = idx ? idx.getX(i + 2) : i + 2
          a.fromBufferAttribute(pos, ia).applyMatrix4(m.matrixWorld)
          b.fromBufferAttribute(pos, ib).applyMatrix4(m.matrixWorld)
          c.fromBufferAttribute(pos, ic).applyMatrix4(m.matrixWorld)
          n.subVectors(c, b).cross(e.subVectors(a, b)).normalize()
          if (n.z >= limit || Math.max(a.z, b.z, c.z) < floor) continue
          out.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z)
        }
      })
      if (!out.length) return
      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.Float32BufferAttribute(out, 3))
      obj = new THREE.Mesh(geo, fill())
      obj.renderOrder = 5
    }
    this.highlight = obj
    this.scene.add(obj)
  }

  /** Turns the support view over: looking from the side with the platform on top, as it prints. */
  turnOver() {
    if (!this.tumbling) return
    const t = this.controls.target
    const dist = this.camera.position.distanceTo(t)
    this.camera.position.copy(t).add(new THREE.Vector3(0.75, -1, -0.35).normalize().multiplyScalar(dist))
    this.camera.up.set(0, 0, -1)
    this.camera.lookAt(t)
  }

  /** Turns camera dragging on or off, for whichever control is in use. */
  private setNav(on: boolean) {
    this.navOn = on
    ;(this.tumbling ? this.tumble : this.controls).enabled = on
  }

  /**
   * The support view tumbles freely, so dragging can turn the print over to see it hanging from
   * the platform as it prints. Everywhere else the view orbits with Z kept up.
   */
  private setTumble(on: boolean) {
    if (on === this.tumbling) return
    this.tumbling = on
    if (on) {
      this.controls.enabled = false
      this.tumble.enabled = this.navOn
      this.tumble.handleResize()
      return
    }
    this.tumble.enabled = false
    // Stand the camera back upright before the orbit control takes over again.
    for (const cam of [this.persp, this.ortho]) cam.up.set(0, 0, 1)
    this.camera.lookAt(this.controls.target)
    this.controls.enabled = this.navOn
    this.controls.update()
  }

  /** Height above the plate printed so far (mm); null shows the whole print. */
  private printedTo: number | null = null
  private printedView: THREE.Group | null = null
  /** What `printedView` was made of, and how high its plate is. */
  private supportLift = 0
  private printedRoot: THREE.Object3D | null = null
  private printedPlate = 0
  /** The surface of the empty inside of a hollowed model, seen when the view is cut. */
  private insideGeo: THREE.BufferGeometry | null = null
  private holes = new THREE.Group()
  private sweep: { from: number; ms: number; top: number; step?: (h: number) => void; done: (finished: boolean) => void } | null = null
  private printedMats = new Map<THREE.Material, { planes: THREE.Plane[] | null; side: THREE.Side }>()
  private below = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0)
  private above = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0)

  /**
   * Shows the print as far as layer height `h` (mm above the plate): solid up to there with the cut
   * face filled, the rest as a faint ghost. Null shows it whole again.
   */
  setPrintedTo(h: number | null) {
    this.wake()
    const cutBefore = this.printedTo !== null
    this.printedTo = h
    // The handles and the outline would sit in front of the cut.
    if (cutBefore !== (h !== null)) {
      this.attachGizmo()
      this.updateBBox()
    }
    const root = this.supportView ?? this.model
    // Only the height changed: move the cut, nothing to build.
    if (h !== null && this.printedView && root && this.printedRoot === root) {
      this.below.constant = this.printedPlate + h
      this.above.constant = -(this.printedPlate + h)
      return
    }
    this.showPrinted()
  }

  /** The empty inside of a hollowed model (world coordinates as it stands), for the cut view. Null for none. */
  setInside(mesh: { position: Float32Array; index: Uint32Array } | null) {
    this.insideGeo?.dispose()
    this.insideGeo = null
    if (mesh?.index.length) {
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.BufferAttribute(mesh.position, 3))
      g.setIndex(new THREE.BufferAttribute(mesh.index, 1))
      g.computeVertexNormals()
      this.insideGeo = g
    }
    this.relearn()
    this.showPrinted()
  }

  /**
   * How far it is from `from` along `dir` to the empty inside, or null when there is none within
   * `far` mm. Without `dir`: the nearest spot of the inside, and the way there.
   */
  insideFrom(from: THREE.Vector3, dir: THREE.Vector3 | null, far: number): { dir: THREE.Vector3; depth: number } | null {
    if (!this.insideGeo) return null
    if (dir) {
      const mesh = new THREE.Mesh(this.insideGeo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }))
      const hit = new THREE.Raycaster(from, dir, 0, far).intersectObject(mesh, false)[0]
      mesh.material.dispose()
      return hit ? { dir, depth: hit.distance } : null
    }
    const p = this.insideGeo.getAttribute('position')
    let best = far * far
    let at = -1
    for (let i = 0; i < p.count; i++) {
      const d = (p.getX(i) - from.x) ** 2 + (p.getY(i) - from.y) ** 2 + (p.getZ(i) - from.z) ** 2
      if (d < best) {
        best = d
        at = i
      }
    }
    if (at < 0 || best < 1e-6) return null
    return { dir: new THREE.Vector3().fromBufferAttribute(p, at).sub(from).normalize(), depth: Math.sqrt(best) }
  }

  /** Holes to be drilled, from `a` (inside) to `b` (outside), drawn as dark openings with a bright rim. */
  setHoles(list: { a: [number, number, number]; b: [number, number, number]; r: number }[]) {
    this.wake()
    for (const o of [...this.holes.children]) this.holes.remove(o)
    disposeObject(this.holes)
    const up = new THREE.Vector3(0, 0, 1)
    for (const h of list) {
      const a = new THREE.Vector3(...h.a)
      const b = new THREE.Vector3(...h.b)
      const out = b.clone().sub(a)
      const len = out.length()
      const g = new THREE.Group()
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(h.r, h.r, len, 32).rotateX(Math.PI / 2).translate(0, 0, len / 2), new THREE.MeshBasicMaterial({ color: 0x050608 }))
      const rim = new THREE.Mesh(new THREE.TorusGeometry(h.r * 1.08, Math.max(0.08, h.r * 0.12), 8, 48).translate(0, 0, len), new THREE.MeshBasicMaterial({ color: new THREE.Color('#3ddcff').multiplyScalar(1.5), toneMapped: false }))
      g.add(tube, rim)
      g.quaternion.setFromUnitVectors(up, out.normalize())
      g.position.copy(a)
      this.holes.add(g)
    }
    this.placeHoles()
  }

  /** How high the model on show stands above the plate (mm): its lift, with supports on show. */
  raisedBy() {
    return this.supportView ? this.supportLift : 0
  }

  /** Holes are kept where the model stands; with supports on show it is raised. */
  private placeHoles() {
    this.holes.position.z = this.supportView ? this.supportShift : 0
  }

  /**
   * Builds the model up from the plate, layer by layer, with the cut face showing what is inside.
   * `step` gets the height (mm). Resolves true at the top, false when stopped.
   */
  playPrinted(ms: number, step?: (h: number) => void): Promise<boolean> {
    this.stopPrinted()
    const root = this.supportView ?? this.model
    if (!root) return Promise.resolve(false)
    root.updateMatrixWorld(true)
    const box = new THREE.Box3().setFromObject(root, true)
    const top = box.max.z - (this.supportView ? 0 : box.min.z)
    this.setPrintedTo(0)
    return new Promise((done) => {
      this.sweep = { from: performance.now(), ms, top, step, done }
    })
  }

  stopPrinted() {
    const s = this.sweep
    this.sweep = null
    s?.done(false)
  }

  private stepSweep(now: number) {
    const s = this.sweep
    if (!s) return
    const k = Math.min(1, (now - s.from) / s.ms)
    this.setPrintedTo(k * s.top)
    s.step?.(k * s.top)
    if (k < 1) return
    this.sweep = null
    s.done(true)
  }

  private showPrinted() {
    const h = this.printedTo
    const root = this.supportView ?? this.model
    if (this.printedView) {
      this.scene.remove(this.printedView)
      this.printedView.traverse((o) => ((o as THREE.Mesh).material as THREE.Material | undefined)?.dispose?.())
      this.printedView = null
    }
    for (const [m, was] of this.printedMats) {
      m.clippingPlanes = was.planes
      m.side = was.side
      m.needsUpdate = true
    }
    this.printedMats.clear()
    this.printedRoot = null
    if (h === null || !root) return
    this.printedRoot = root
    root.updateMatrixWorld(true)
    // The plate: under the supports, or the bottom of a model printed flat on it.
    const plate = this.supportView ? 0 : new THREE.Box3().setFromObject(root, true).min.z
    this.printedPlate = plate
    this.below.constant = plate + h
    this.above.constant = -(plate + h)
    const cap = new THREE.MeshBasicMaterial({ color: this.accent, side: THREE.BackSide, clippingPlanes: [this.below], polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 4, toneMapped: false })
    const ghost = new THREE.MeshBasicMaterial({ color: 0x9fb3c8, transparent: true, opacity: 0.1, depthWrite: false, clippingPlanes: [this.above], toneMapped: false })
    const g = new THREE.Group()
    root.traverse((o) => {
      const m = o as THREE.Mesh
      if (!m.isMesh || (!m.visible && root !== this.supportView)) return
      for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
        if (!this.printedMats.has(mat)) this.printedMats.set(mat, { planes: mat.clippingPlanes, side: mat.side })
        mat.clippingPlanes = [this.below]
        // Outsides only, so the filled cut shows through the opening.
        mat.side = THREE.FrontSide
        mat.needsUpdate = true
      }
      for (const mat of [cap, ghost]) {
        const copy = new THREE.Mesh(m.geometry, mat)
        copy.matrixAutoUpdate = false
        copy.matrix.copy(m.matrixWorld)
        copy.raycast = () => {}
        g.add(copy)
      }
    })
    if (this.insideGeo) {
      const lift = new THREE.Matrix4().makeTranslation(0, 0, this.supportView ? this.supportShift : 0)
      const wall = new THREE.MeshStandardMaterial({ color: 0x6d7c8f, roughness: 0.7, metalness: 0, clippingPlanes: [this.below] })
      for (const mat of [wall, cap, ghost]) {
        const m = new THREE.Mesh(this.insideGeo, mat)
        m.matrixAutoUpdate = false
        m.matrix.copy(lift)
        m.raycast = () => {}
        g.add(m)
      }
    }
    this.printedView = g
    this.scene.add(g)
  }

  /** The shown model's current world transform. */
  modelMatrix() {
    this.model?.updateMatrixWorld(true)
    return this.model ? this.model.matrixWorld.clone() : null
  }

  /** Shows `model`; the gizmo and bounding box follow `target` (default: the whole model). */
  setModel(model: THREE.Object3D | null, target: THREE.Object3D | null = model) {
    this.relearn()
    if (this.model && this.model !== model) {
      this.scene.remove(this.model)
      this.model.visible = true
    }
    this.gizmo.detach()
    this.model = model
    this.target = model ? target : null
    if (model) {
      this.scene.add(model)
      this.attachGizmo()
    }
    this.updateBBox()
  }

  /** Points the gizmo and bounding box at one part of the model. */
  /**
   * Shows only `part` of the model (null shows them all). The others move to a layer the camera
   * does not draw, so they stay in the scene for saving and checking, and can't be clicked.
   */
  private cutPlane: THREE.Group | null = null
  /** Shows a see-through plane across `axis` at `at` mm, sized to the selected part (null hides it). */
  setCutPlane(axis: 'x' | 'y' | 'z' | null, at: number) {
    if (this.cutPlane) {
      this.scene.remove(this.cutPlane)
      this.cutPlane.traverse((o) => {
        const m = o as THREE.Mesh
        m.geometry?.dispose()
        ;(m.material as THREE.Material | undefined)?.dispose()
      })
      this.cutPlane = null
    }
    const target = this.target ?? this.model
    if (!axis || !target || !Number.isFinite(at)) return this.changed()
    const box = new THREE.Box3().setFromObject(target, true)
    const size = box.getSize(new THREE.Vector3()).multiplyScalar(1.25).addScalar(6)
    const c = box.getCenter(new THREE.Vector3())
    const w = axis === 'x' ? size.y : size.x
    const h = axis === 'z' ? size.y : size.z
    const geo = new THREE.PlaneGeometry(w, h)
    if (axis === 'x') geo.rotateY(Math.PI / 2)
    else if (axis === 'y') geo.rotateX(Math.PI / 2)
    const g = new THREE.Group()
    const fill = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: this.accent, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false }))
    const edge = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: this.accent.clone().multiplyScalar(1.6), toneMapped: false }))
    g.add(fill, edge)
    g.position.copy(c)
    g.position[axis] = at
    g.renderOrder = 20
    this.cutPlane = g
    this.scene.add(g)
    this.changed()
  }

  setIsolated(part: THREE.Object3D | null) {
    this.wake()
    if (!this.model) return
    for (const child of this.model.children) {
      const hide = !!part && child !== part
      child.traverse((o) => (hide ? o.layers.set(2) : o.layers.set(0)))
    }
    this.changed()
  }

  setTarget(target: THREE.Object3D | null) {
    this.wake()
    this.target = target
    this.attachGizmo()
    this.updateBBox()
  }

  /** The direct child of the model under the given screen point, if any. */
  private pick(clientX: number, clientY: number): THREE.Object3D | null {
    if (!this.model) return null
    const rect = this.renderer.domElement.getBoundingClientRect()
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1)
    const ray = new THREE.Raycaster()
    ray.setFromCamera(ndc, this.camera)
    const hit = ray.intersectObject(this.model, true)[0]
    let o: THREE.Object3D | null = hit?.object ?? null
    while (o && o.parent !== this.model) o = o.parent
    return o
  }

  setTool(tool: Tool) {
    this.wake()
    this.tool = tool
    if (!this.surfaceTool()) this.setBrush(null)
    this.attachGizmo()
  }

  private surfaceTool() {
    return this.tool === 'paint' || this.tool === 'measure' || this.tool === 'pin' || this.tool === 'sculpt'
  }

  /** Spots on downward-facing surface within `r` of a point, about `step` apart. */
  surfaceNear(at: { x: number; y: number; z: number }, r: number, step: number): { x: number; y: number; z: number }[] {
    if (!this.model) return []
    const out: { x: number; y: number; z: number }[] = []
    const ray = new THREE.Raycaster()
    ray.layers.set(0)
    ray.far = r * 2
    const n = Math.ceil(r / step)
    for (let i = -n; i <= n; i++)
      for (let j = -n; j <= n; j++) {
        // On a fixed grid, so strokes over the same place agree.
        const x = Math.round(at.x / step + i) * step
        const y = Math.round(at.y / step + j) * step
        if (Math.hypot(x - at.x, y - at.y) > r) continue
        ray.set(new THREE.Vector3(x + 1e-4, y + 2e-4, at.z - r), new THREE.Vector3(0, 0, 1))
        for (const h of ray.intersectObject(this.model, true)) {
          if (!h.face || !(h.object as THREE.Mesh).isMesh) continue
          if (h.face.normal.clone().transformDirection(h.object.matrixWorld).z > -0.05) continue
          out.push({ x: h.point.x, y: h.point.y, z: h.point.z })
          break
        }
      }
    return out
  }

  /** The model's surface under a screen point (isolated-away parts don't count). */
  surfaceHit(clientX: number, clientY: number): SurfaceHit | null {
    if (!this.model) return null
    const rect = this.renderer.domElement.getBoundingClientRect()
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1)
    const ray = new THREE.Raycaster()
    ray.setFromCamera(ndc, this.camera)
    ray.layers.set(0)
    const hit = ray.intersectObject(this.model, true).find((h) => (h.object as THREE.Mesh).isMesh && h.face)
    if (!hit || hit.faceIndex == null) return null
    let part: THREE.Object3D | null = hit.object
    while (part && part.parent !== this.model) part = part.parent
    if (!part) return null
    // Index of the triangle in the part's traversal order (meshes before this one come first).
    let offset = 0
    let found = false
    part.traverse((o) => {
      const m = o as THREE.Mesh
      if (found || !m.isMesh) return
      if (m === hit.object) {
        found = true
        return
      }
      const g = m.geometry
      const pos = g.getAttribute('position')
      if (pos) offset += (g.index ? g.index.count : pos.count) / 3
    })
    const normal = hit.face!.normal.clone().transformDirection(hit.object.matrixWorld)
    return { part, point: hit.point.clone(), normal, tri: offset + hit.faceIndex }
  }

  /** The brush outline on the surface (null hides it). */
  setBrush(at: { point: THREE.Vector3; normal: THREE.Vector3 } | null, radius = 1, color: THREE.Color = this.accent) {
    this.wake()
    if (!at) {
      if (this.brush) this.brush.visible = false
      return
    }
    if (!this.brush) {
      const geo = new THREE.RingGeometry(0.9, 1, 48)
      this.brush = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: this.accent, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthTest: false, toneMapped: false }))
      this.brush.renderOrder = 30
      this.scene.add(this.brush)
    }
    ;(this.brush.material as THREE.MeshBasicMaterial).color.copy(color).multiplyScalar(1.4)
    this.brush.visible = true
    this.brush.position.copy(at.point).addScaledVector(at.normal, 0.05)
    this.brush.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), at.normal.clone().normalize())
    this.brush.scale.setScalar(Math.max(0.05, radius))
  }

  /** Painted areas (or a heatmap), as world-space triangles with a colour per vertex; null clears. */
  setOverlay(positions: Float32Array | null, colors?: Float32Array, opacity = 0.85) {
    this.wake()
    if (this.overlay) {
      this.scene.remove(this.overlay)
      this.overlay.geometry.dispose()
      ;(this.overlay.material as THREE.Material).dispose()
      this.overlay = null
    }
    if (!positions?.length || !colors) return
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: opacity < 1, opacity, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, depthWrite: false })
    this.overlay = new THREE.Mesh(geo, mat)
    this.overlay.renderOrder = 5
    this.overlay.visible = !this.preview?.visible
    this.scene.add(this.overlay)
  }

  /** A measurement: points joined by lines (world space); empty clears. */
  setMeasure(points: THREE.Vector3[]) {
    this.wake()
    if (this.measureView) {
      this.scene.remove(this.measureView)
      this.measureView.traverse((o) => {
        const m = o as THREE.Mesh
        m.geometry?.dispose()
        ;(m.material as THREE.Material | undefined)?.dispose()
      })
      this.measureView = null
    }
    if (!points.length) return
    const g = new THREE.Group()
    const color = this.accent.clone().multiplyScalar(1.6)
    for (const p of points) {
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.6, 12, 8), new THREE.MeshBasicMaterial({ color, depthTest: false, toneMapped: false }))
      dot.position.copy(p)
      dot.renderOrder = 31
      g.add(dot)
    }
    if (points.length > 1) {
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), new THREE.LineBasicMaterial({ color, depthTest: false, toneMapped: false }))
      line.renderOrder = 31
      g.add(line)
    }
    this.measureView = g
    this.scene.add(g)
  }

  private attachGizmo() {
    if (!this.model || !this.target || this.tool === 'select' || this.surfaceTool() || this.preview?.visible || this.supportView || this.printedTo !== null) {
      this.gizmo.detach()
      return
    }
    this.gizmo.setMode(this.tool === 'move' ? 'translate' : (this.tool as 'rotate' | 'scale'))
    this.gizmo.setSpace(this.tool === 'scale' ? 'local' : 'world')
    this.gizmo.attach(this.target)
  }

  setSnapping(on: boolean) {
    this.gizmo.setTranslationSnap(on ? 1 : null)
    this.gizmo.setRotationSnap(on ? THREE.MathUtils.degToRad(15) : null)
    this.gizmo.setScaleSnap(on ? 0.05 : null)
  }

  /** Call after changing the model's transform from outside the gizmo. */
  changed() {
    this.wake()
    this.updateBBox()
  }

  setShowBBox(on: boolean) {
    this.showBBox = on
    this.updateBBox()
  }

  setShowGrid(on: boolean) {
    this.wake()
    this.bed.visible = on
  }

  setWireframe(on: boolean) {
    this.wake()
    this.model?.traverse((o) => {
      const mesh = o as THREE.Mesh
      if (!mesh.isMesh) return
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        ;(m as THREE.MeshStandardMaterial).wireframe = on
      }
    })
  }

  /** Exact (every vertex) unless dragging, where the quick estimate keeps the gizmo smooth. */
  private updateBBox(precise = true) {
    this.wake()
    if (!this.model || !this.target || !this.showBBox || !this.model.visible || (this.printedTo !== null && !this.supportView)) {
      this.bboxHelper.visible = false
      return
    }
    this.bboxHelper.box.setFromObject(this.target, precise)
    this.bboxHelper.visible = !this.bboxHelper.box.isEmpty()
  }

  setProjection(p: Projection) {
    this.wake()
    const next = p === 'perspective' ? this.persp : this.ortho
    if (next === this.camera) return
    const dist = this.camera.position.distanceTo(this.controls.target)
    next.position.copy(this.camera.position)
    next.quaternion.copy(this.camera.quaternion)
    next.up.copy(this.camera.up)
    if (next === this.ortho) {
      // Match the visible area of the perspective view at the target distance.
      this.orthoHalf = dist * Math.tan(THREE.MathUtils.degToRad(this.persp.fov / 2))
      this.ortho.zoom = 1
      this.applyOrthoFrustum()
    }
    this.camera = next
    this.renderPass.camera = next
    this.controls.object = next
    this.tumble.object = next
    this.gizmo.camera = next
    this.controls.update()
  }

  /** Bounding sphere of the model, or of the plate when empty. */
  private focusSphere() {
    const sphere = new THREE.Sphere()
    if (this.preview?.visible && this.pvData && this.pvData.positions.length) {
      const o = this.preview.position
      const box = new THREE.Box3(new THREE.Vector3(...this.pvData.min).add(o), new THREE.Vector3(...this.pvData.max).add(o))
      return box.getBoundingSphere(sphere)
    }
    if (this.model?.visible) {
      const box = new THREE.Box3().setFromObject(this.model)
      if (!box.isEmpty()) return box.getBoundingSphere(sphere)
    }
    sphere.set(new THREE.Vector3(0, 0, 0), Math.max(this.bedW, this.bedD) * 0.6)
    return sphere
  }

  fit() {
    const dir = this.camera.position.clone().sub(this.controls.target).normalize()
    this.frame(dir)
  }

  /**
   * The preset views show the whole plate with the model on it, so a small print looks small next
   * to the bed (true to size). Fit (F) still zooms in on the model alone.
   */
  view(preset: ViewPreset) {
    this.frame(VIEW_DIRS[preset].clone().normalize(), this.plateSphere())
  }

  private plateSphere(): THREE.Sphere {
    const box = new THREE.Box3(new THREE.Vector3(-this.bedW / 2, -this.bedD / 2, 0), new THREE.Vector3(this.bedW / 2, this.bedD / 2, 0))
    const model = this.focusSphere()
    box.expandByPoint(model.center.clone().addScalar(-model.radius).setZ(Math.max(0, model.center.z - model.radius)))
    box.expandByPoint(model.center.clone().addScalar(model.radius))
    // Most of the plate's sphere is empty air above it; trim so the plate fills the view.
    const sphere = box.getBoundingSphere(new THREE.Sphere())
    sphere.radius *= 0.82
    return sphere
  }

  private frame(dir: THREE.Vector3, sphere?: THREE.Sphere) {
    // The panel may have just been shown or resized; measure before framing.
    this.resize()
    const s = sphere ?? this.focusSphere()
    // Turn about the plate's middle, at the height of what is shown, and reach far enough to see it all.
    const center = new THREE.Vector3(0, 0, Math.max(0, s.center.z))
    const r = Math.max(s.radius + Math.hypot(s.center.x, s.center.y), 1)
    // Fit whichever of the vertical or horizontal field of view is tighter.
    const vHalf = THREE.MathUtils.degToRad(this.persp.fov / 2)
    const hHalf = Math.atan(Math.tan(vHalf) * this.persp.aspect)
    const dist = (r / Math.sin(Math.min(vHalf, hHalf))) * 1.08
    this.controls.target.copy(center)
    this.camera.position.copy(center).addScaledVector(dir, dist)
    this.persp.near = Math.max(0.01, dist / 1000)
    this.persp.far = dist * 50
    this.persp.updateProjectionMatrix()
    this.orthoHalf = (r * 1.15) / Math.min(1, this.persp.aspect)
    this.ortho.zoom = 1
    this.ortho.position.copy(this.camera.position)
    this.applyOrthoFrustum()
    // Preset views and Fit stand the view upright again after tumbling.
    for (const cam of [this.persp, this.ortho]) cam.up.set(0, 0, 1)
    this.camera.lookAt(center)
    this.controls.update()
  }

  // ---- Slice preview ---------------------------------------------------------

  /**
   * Shows sliced G-code as coloured toolpaths. `center` is the bed centre in G-code
   * coordinates, so the toolpaths sit on the plate the way the printer will place them.
   */
  setPreview(p: GcodePreview | null, colorOf: (feature: string) => string, center: [number, number] = [this.bedW / 2, this.bedD / 2]) {
    this.relearn()
    if (this.preview) {
      this.scene.remove(this.preview)
      disposeObject(this.preview)
    }
    this.preview = null
    this.ghost = null
    this.pvPlaying = false
    this.pvLayers = this.pvTop = this.pvTravel = null
    this.pvData = p
    if (!p) {
      if (this.model) this.model.visible = true
      this.attachGizmo()
      this.updateBBox()
      return
    }
    const count = p.positions.length / 3
    const colors = new Float32Array(count * 3)
    const palette = p.features.map((f) => new THREE.Color(colorOf(f)))
    for (let s = 0; s < p.featureOf.length; s++) {
      const c = palette[p.featureOf[s]!] ?? palette[0]!
      for (let k = 0; k < 2; k++) {
        const o = (s * 2 + k) * 3
        colors[o] = c.r
        colors[o + 1] = c.g
        colors[o + 2] = c.b
      }
    }
    const pos = new THREE.BufferAttribute(p.positions, 3)
    this.pvFeatureColors = colors.slice()
    const col = new THREE.BufferAttribute(colors, 3)
    this.pvColor = col
    const geo = () => {
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', pos)
      g.setAttribute('color', col)
      return g
    }
    this.pvLayers = new THREE.LineSegments(geo(), new THREE.LineBasicMaterial({ vertexColors: true, toneMapped: false }))
    // The current layer is drawn again in HDR so it glows.
    this.pvTop = new THREE.LineSegments(geo(), new THREE.LineBasicMaterial({ vertexColors: true, toneMapped: false, color: new THREE.Color(2.4, 2.4, 2.4) }))
    this.pvTop.renderOrder = 1
    const tg = new THREE.BufferGeometry()
    tg.setAttribute('position', new THREE.BufferAttribute(p.travels, 3))
    this.pvTravel = new THREE.LineSegments(tg, new THREE.LineBasicMaterial({ color: '#3a7bd5', transparent: true, opacity: 0.35 }))
    this.pvTravel.visible = false
    for (const l of [this.pvLayers, this.pvTop, this.pvTravel]) l.frustumCulled = false
    this.preview = new THREE.Group()
    this.ghost = makeGhostNozzle()
    this.ghost.visible = false
    this.preview.add(this.pvLayers, this.pvTop, this.pvTravel, this.ghost)
    this.preview.position.set(-center[0], -center[1], 0)
    this.scene.add(this.preview)
    this.setPreviewLayer(p.layerEnds.length)
    this.setPreviewVisible(true)
  }

  /**
   * Recolours the toolpaths: `perSegment` holds r g b (0–1) for each extrusion segment.
   * null goes back to the feature colours.
   */
  setPreviewColors(perSegment: Float32Array | null) {
    this.wake()
    const col = this.pvColor
    if (!col || !this.pvFeatureColors) return
    const out = col.array as Float32Array
    if (!perSegment) out.set(this.pvFeatureColors)
    else {
      const n = Math.min(perSegment.length / 3, out.length / 6)
      for (let s = 0; s < n; s++) {
        const r = perSegment[s * 3]!
        const g = perSegment[s * 3 + 1]!
        const b = perSegment[s * 3 + 2]!
        const o = s * 6
        out[o] = out[o + 3] = r
        out[o + 1] = out[o + 4] = g
        out[o + 2] = out[o + 5] = b
      }
    }
    col.needsUpdate = true
  }

  /** First travel whose `travelBefore` is >= seg (or > seg when `after`). */
  private travelAt(seg: number, after: boolean) {
    const tb = this.pvData?.travelBefore
    if (!tb) return 0
    let lo = 0
    let hi = tb.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (after ? tb[mid]! <= seg : tb[mid]! < seg) lo = mid + 1
      else hi = mid
    }
    return lo
  }

  /** True while the nozzle is on a travel move (between extrusions). */
  private get onTravel() {
    const tb = this.pvData?.travelBefore
    return !!tb && this.pvFrac === 0 && this.pvTr < tb.length && tb[this.pvTr]! <= this.pvSeg
  }

  /** Shows layers 1..n (n counts from 1). Stops playback; play then carries on from the end of layer n. */
  setPreviewLayer(n: number) {
    this.wake()
    const p = this.pvData
    if (!p || !this.pvLayers || !this.pvTop || !this.pvTravel) return
    this.pvPlaying = false
    const layers = p.layerEnds.length
    this.pvLayer = Math.max(1, Math.min(layers, Math.round(n)))
    const end = p.layerEnds[this.pvLayer - 1] ?? 0
    const start = this.pvLayer > 1 ? p.layerEnds[this.pvLayer - 2]! : 0
    this.pvLayers.geometry.setDrawRange(0, end * 2)
    this.pvTop.geometry.setDrawRange(start * 2, (end - start) * 2)
    this.pvTravel.geometry.setDrawRange(0, (p.travelEnds[this.pvLayer - 1] ?? 0) * 2)
    this.pvSeg = end
    this.pvFrac = 0
    this.pvTr = this.travelAt(end, false)
    this.pvTFrac = 0
    if (this.ghost) this.ghost.visible = false
  }

  // ---- Playback: the path drawn move by move, with a ghost nozzle ------------------

  private get pvSegments() {
    return this.pvData ? this.pvData.featureOf.length : 0
  }

  /** Starts playing at `mmPerSecond` along the path. From the very end, it starts again at the bottom. */
  playPreview(mmPerSecond = this.pvSpeed) {
    if (!this.pvData || !this.pvSegments) return
    this.pvSpeed = mmPerSecond
    if (this.pvSeg >= this.pvSegments) {
      this.pvSeg = 0
      this.pvFrac = 0
      this.pvTr = 0
      this.pvTFrac = 0
    }
    this.pvPlaying = true
    this.pvLast = performance.now()
    this.showPlayback()
  }

  pausePreview() {
    if (!this.pvPlaying) return
    this.pvPlaying = false
    this.report(true)
  }

  setPreviewSpeed(mmPerSecond: number) {
    this.pvSpeed = mmPerSecond
  }

  /** Jumps to a point along the path (0–1), keeping play or pause as it was. */
  seekPreview(f: number) {
    if (!this.pvData) return
    const total = this.pvSegments
    const at = Math.max(0, Math.min(1, f)) * total
    this.pvSeg = Math.min(total, Math.floor(at))
    this.pvFrac = this.pvSeg < total ? at - this.pvSeg : 0
    this.pvTr = this.travelAt(this.pvSeg, this.pvFrac > 0)
    this.pvTFrac = 0
    this.pvLast = performance.now()
    this.showPlayback()
    this.report(true)
  }

  /** Back to the first move, paused, with nothing printed yet. */
  restartPreview() {
    if (!this.pvData) return
    this.pvPlaying = false
    this.pvSeg = 0
    this.pvFrac = 0
    this.pvTr = 0
    this.pvTFrac = 0
    this.showPlayback()
    this.report(true)
  }

  private stepPlayback() {
    if (!this.pvPlaying || !this.pvData) return
    const now = performance.now()
    // Long frames (a hidden window) don't jump the print ahead.
    const dt = Math.min(0.1, (now - this.pvLast) / 1000)
    this.pvLast = now
    const pos = this.pvData.positions
    const tv = this.pvData.travels
    const nT = this.pvData.travelBefore.length
    const total = this.pvSegments
    let left = this.pvSpeed * dt
    let guard = 400_000
    // Travel moves play too, three times faster than printing (as on most printers).
    const TRAVEL = 3
    while (left > 0 && guard-- > 0) {
      if (this.onTravel) {
        const o = this.pvTr * 6
        const len = Math.max(1e-3, Math.hypot(tv[o + 3]! - tv[o]!, tv[o + 4]! - tv[o + 1]!, tv[o + 5]! - tv[o + 2]!))
        const rest = (len * (1 - this.pvTFrac)) / TRAVEL
        if (left >= rest) {
          left -= rest
          this.pvTr++
          this.pvTFrac = 0
        } else {
          this.pvTFrac += (left * TRAVEL) / len
          left = 0
        }
        continue
      }
      if (this.pvSeg >= total) break
      const o = this.pvSeg * 6
      const len = Math.max(1e-3, Math.hypot(pos[o + 3]! - pos[o]!, pos[o + 4]! - pos[o + 1]!, pos[o + 5]! - pos[o + 2]!))
      const rest = len * (1 - this.pvFrac)
      if (left >= rest) {
        left -= rest
        this.pvSeg++
        this.pvFrac = 0
      } else {
        this.pvFrac += left / len
        left = 0
      }
    }
    if (this.pvSeg >= total && this.pvTr >= nT) this.pvPlaying = false
    this.showPlayback()
    this.report(!this.pvPlaying)
  }

  /** Draws everything printed so far and puts the ghost nozzle where the print has got to. */
  private showPlayback() {
    this.wake()
    const p = this.pvData
    if (!p || !this.pvLayers || !this.pvTop || !this.pvTravel || !this.ghost) return
    const total = this.pvSegments
    const seg = Math.min(this.pvSeg, total)
    // Layer holding the current segment (first layer whose end is past it).
    let lo = 0
    let hi = p.layerEnds.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (p.layerEnds[mid]! > seg) hi = mid
      else lo = mid + 1
    }
    this.pvLayer = lo + 1
    const start = lo > 0 ? p.layerEnds[lo - 1]! : 0
    this.pvLayers.geometry.setDrawRange(0, seg * 2)
    this.pvTop.geometry.setDrawRange(start * 2, Math.max(0, seg - start) * 2)
    const travelling = this.onTravel
    this.pvTravel.geometry.setDrawRange(0, Math.min(p.travelBefore.length, this.pvTr + (travelling ? 1 : 0)) * 2)
    if (seg >= total && !travelling) {
      this.ghost.visible = false
      return
    }
    const o = (travelling ? this.pvTr : seg) * 6
    const f = travelling ? this.pvTFrac : this.pvFrac
    const a = travelling ? p.travels : p.positions
    this.ghost.position.set(a[o]! + (a[o + 3]! - a[o]!) * f, a[o + 1]! + (a[o + 4]! - a[o + 1]!) * f, a[o + 2]! + (a[o + 5]! - a[o + 2]!) * f)
    this.ghost.visible = true
  }

  /** Tells the app the layer and progress, at most ten times a second unless `now`. */
  private report(now: boolean) {
    const t = performance.now()
    if (!now && t - this.pvReported < 100) return
    this.pvReported = t
    const total = this.pvSegments
    this.onPreviewProgress?.(this.pvLayer, total ? Math.min(1, (this.pvSeg + this.pvFrac) / total) : 0, this.pvPlaying)
  }

  setPreviewTravel(on: boolean) {
    this.wake()
    if (this.pvTravel) this.pvTravel.visible = on
  }

  /** Switches between the toolpaths and the model. */
  setPreviewVisible(on: boolean) {
    this.wake()
    if (!on) this.pausePreview()
    if (this.preview) this.preview.visible = on
    if (this.model) this.model.visible = !(on && this.preview)
    if (this.overlay) this.overlay.visible = !(on && this.preview)
    this.attachGizmo()
    this.updateBBox()
  }

  /** A small thumbnail of the current view (used for library cards). */
  snapshot(max = 360): string | null {
    const src = this.renderer.domElement
    if (!src.width || !src.height) return null
    this.gizmo.getHelper().visible = false
    this.composer.render()
    const scale = Math.min(1, max / Math.max(src.width, src.height))
    const c = document.createElement('canvas')
    c.width = Math.round(src.width * scale)
    c.height = Math.round(src.height * scale)
    c.getContext('2d')?.drawImage(src, 0, 0, c.width, c.height)
    this.gizmo.getHelper().visible = true
    return c.toDataURL('image/webp', 0.82)
  }

  /** A picture of what will print, model and supports, from the front: for the printer's own screen. */
  portrait(supports: Float32Array | null, size: number, lift = 0): HTMLCanvasElement | null {
    if (!this.model) return null
    this.model.updateMatrixWorld(true)
    const scene = new THREE.Scene()
    scene.background = new THREE.Color('#101216')
    scene.add(new THREE.HemisphereLight(0xffffff, 0x3a3f47, 1.6))
    const key = new THREE.DirectionalLight(0xffffff, 2.2)
    key.position.set(180, -260, 260)
    scene.add(key)
    const own: { dispose(): void }[] = []
    const body = new THREE.MeshStandardMaterial({ color: 0xd9dce1, roughness: 0.6, side: THREE.DoubleSide })
    own.push(body)
    const box = new THREE.Box3()
    const base = new THREE.Box3().setFromObject(this.model, true)
    this.model.traverse((o) => {
      const m = o as THREE.Mesh
      if (!m.isMesh || !m.visible) return
      const copy = new THREE.Mesh(m.geometry, body)
      copy.matrixAutoUpdate = false
      copy.matrix.copy(m.matrixWorld)
      if (supports?.length) copy.matrix.premultiply(new THREE.Matrix4().makeTranslation(0, 0, lift - base.min.z))
      scene.add(copy)
    })
    box.copy(base)
    if (supports?.length) box.translate(new THREE.Vector3(0, 0, lift - base.min.z))
    if (supports?.length) {
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.BufferAttribute(supports, 3))
      g.computeVertexNormals()
      g.computeBoundingBox()
      const mat = new THREE.MeshStandardMaterial({ color: 0x2fb4ff, roughness: 0.6 })
      own.push(g, mat)
      const mesh = new THREE.Mesh(g, mat)
      scene.add(mesh)
      box.union(g.boundingBox!)
    }
    const mid = box.getCenter(new THREE.Vector3())
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10000)
    cam.up.set(0, 0, 1)
    const far = box.getSize(new THREE.Vector3()).length() || 1
    cam.position.copy(mid).add(new THREE.Vector3(0.55, -1, 0.28).normalize().multiplyScalar(far * 2))
    cam.lookAt(mid)
    cam.updateMatrixWorld(true)
    let reach = 1
    for (let i = 0; i < 8; i++) {
      const p = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).applyMatrix4(cam.matrixWorldInverse)
      reach = Math.max(reach, Math.abs(p.x), Math.abs(p.y))
    }
    reach *= 1.06
    Object.assign(cam, { left: -reach, right: reach, top: reach, bottom: -reach })
    cam.updateProjectionMatrix()
    // Its own small renderer, so the view on screen isn't touched.
    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
    } catch {
      return null
    }
    renderer.setSize(size, size, false)
    renderer.render(scene, cam)
    const c = document.createElement('canvas')
    c.width = c.height = size
    c.getContext('2d')?.drawImage(renderer.domElement, 0, 0)
    renderer.renderLists.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
    for (const o of own) o.dispose()
    return c
  }

  dispose() {
    this.setPreview(null, () => '#fff')
    this.clearMarks()
    this.setIslands(null, null)
    cancelAnimationFrame(this.raf)
    this.disposed = true
    this.stopPrinted()
    this.insideGeo?.dispose()
    clearTimeout(this.lightJob)
    this.packing?.terminate()
    for (const { geo } of this.packed.values()) geo?.dispose()
    this.packed.clear()
    for (const { geo } of this.lights.values()) geo.dispose()
    this.lights.clear()
    for (const type of HOLDS) window.removeEventListener(type, this.holding, { capture: true })
    for (const type of WAKERS) window.removeEventListener(type, this.wake, { capture: true })
    this.ro.disconnect()
    this.gizmo.dispose()
    this.controls.dispose()
    this.tumble.dispose()
    this.composer.dispose()
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }
}

/**
 * A see-through hotend, life size, with the nozzle tip at the origin: nozzle cone, hex, heater
 * block and heat sink, as faint glass with glowing outlines and a bright dot where plastic comes out.
 */
function makeGhostNozzle(): THREE.Group {
  const g = new THREE.Group()
  const glass = new THREE.MeshBasicMaterial({ color: '#7fe9ff', transparent: true, opacity: 0.16, depthWrite: false, toneMapped: false })
  const line = new THREE.LineBasicMaterial({ color: new THREE.Color(0.55, 1.5, 1.8), transparent: true, opacity: 0.8, depthWrite: false, toneMapped: false })
  const part = (geo: THREE.BufferGeometry) => {
    const m = new THREE.Mesh(geo, glass)
    m.renderOrder = 3
    const e = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 25), line)
    e.renderOrder = 4
    g.add(m, e)
  }
  // Nozzle: a cone pointing down, tip at z = 0.
  part(new THREE.ConeGeometry(2.6, 4, 20, 1, true).rotateX(-Math.PI / 2).translate(0, 0, 2))
  // Nozzle hex.
  part(new THREE.CylinderGeometry(3.6, 3.6, 2.4, 6).rotateX(Math.PI / 2).translate(0, 0, 5.2))
  // Heater block, offset to one side like most hotends.
  part(new THREE.BoxGeometry(20, 16, 10).translate(4, 0, 11.4))
  // Heat break and heat sink.
  part(new THREE.CylinderGeometry(1.6, 1.6, 4, 12).rotateX(Math.PI / 2).translate(0, 0, 18.4))
  part(new THREE.CylinderGeometry(7, 7, 18, 24).rotateX(Math.PI / 2).translate(0, 0, 29.4))
  // The hot tip.
  const tip = new THREE.Mesh(new THREE.SphereGeometry(0.35, 12, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.3, 0.75, 0.3), toneMapped: false }))
  tip.renderOrder = 5
  g.add(tip)
  for (const o of g.children) o.frustumCulled = false
  return g
}

function disposeObject(root: THREE.Object3D) {
  root.traverse((o) => {
    const m = o as THREE.Mesh
    m.geometry?.dispose()
    const mat = m.material as THREE.Material | THREE.Material[] | undefined
    for (const x of Array.isArray(mat) ? mat : mat ? [mat] : []) x.dispose()
  })
}
