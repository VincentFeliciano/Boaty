// Reads what slicers keep in a 3MF beyond its shapes: which filament prints each part, colours painted
// on the surface, painted supports and seams, helper parts, and plates. Understands Bambu Studio and
// OrcaSlicer projects (as found on MakerWorld), PrusaSlicer projects, and colours stored the standard
// 3MF way. Pure: no DOM, no Three.js. The file is untrusted: anything odd is skipped, never run.
import { strFromU8, unzipSync } from 'three/examples/jsm/libs/fflate.module.js'
import { paintStates, readPaint, writePaint, mapPaint, type PaintTree } from '../paintCode.ts'

export type PaintKind = 'color' | 'supports' | 'seam'
export type HelperKind = 'modifier' | 'support-blocker' | 'support-enforcer' | 'negative'

/** Consecutive triangles of an object that print with one filament. */
export interface Piece {
  name: string
  count: number
  filament: number
}

export interface ImportedObject {
  name: string
  /** Triangles in millimetres as placed on the plate, 9 numbers each. */
  tris: Float32Array
  pieces: Piece[]
  /** One state per triangle; for a split triangle the one covering most of it. */
  paint: Partial<Record<PaintKind, Uint8Array>>
  /** Split triangles' full paint, by triangle number. */
  codes: Partial<Record<PaintKind, Record<number, string>>>
  helpers: { name: string; kind: HelperKind; tris: Float32Array; filament?: number }[]
}

export interface ImportedPlate {
  name: string
  objects: ImportedObject[]
}

export interface Slicer3mf {
  plates: ImportedPlate[]
  /** Colour and material of each filament the file uses; pieces and paint count from 1 into this. */
  filaments: { color: string; material: string }[]
}

const MAX_FILAMENTS = 16
const DEFAULTS = ['#F2C94C', '#2F80ED', '#E5484D', '#30A46C', '#F2F2F2', '#1C1C1E', '#F76B15', '#8E4EC6', '#00A2C7', '#E93D82', '#A18072', '#8B8D98', '#BDEE63', '#5B5BD6', '#FFB3A7', '#0B6E4F']

const unescape = (s: string) =>
  s.replace(/&(?:lt|gt|quot|apos|amp|#(\d+)|#x([0-9a-f]+));/gi, (m, d, h) =>
    d || h ? String.fromCodePoint(Math.min(0x10ffff, d ? Number(d) : parseInt(h, 16))) : ({ '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&amp;': '&' } as Record<string, string>)[m.toLowerCase()]!,
  )

/** One attribute of a tag's text, or undefined. */
function attr(tag: string, name: string): string | undefined {
  for (let i = tag.indexOf(name); i >= 0; i = tag.indexOf(name, i + 1)) {
    const before = tag.charCodeAt(i - 1)
    if (before !== 32 && before !== 10 && before !== 9 && before !== 13) continue
    let j = i + name.length
    while (tag[j] === ' ') j++
    if (tag[j] !== '=') continue
    j++
    while (tag[j] === ' ') j++
    const q = tag[j]
    if (q !== '"' && q !== "'") continue
    const end = tag.indexOf(q, j + 1)
    return end < 0 ? undefined : tag.slice(j + 1, end)
  }
  return undefined
}

const PAINT_ATTRS: [PaintKind, string][] = [
  ['color', 'paint_color'],
  ['color', 'slic3rpe:mmu_segmentation'],
  ['supports', 'paint_supports'],
  ['supports', 'slic3rpe:custom_supports'],
  ['seam', 'paint_seam'],
  ['seam', 'slic3rpe:custom_seam'],
]

/** x' = x·m0 + y·m3 + z·m6 + m9, and so on (the 3MF order). */
type Mat = number[]
const IDENTITY: Mat = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]
function matrix(s: string | undefined): Mat {
  const m = (s ?? '').trim().split(/\s+/).map(Number)
  return m.length === 12 && m.every(Number.isFinite) ? m : IDENTITY
}
/** First `a`, then `b`. */
function then(a: Mat, b: Mat): Mat {
  const out: number[] = []
  for (let r = 0; r < 4; r++)
    for (let c = 0; c < 3; c++) out.push(a[r * 3]! * b[c]! + a[r * 3 + 1]! * b[3 + c]! + a[r * 3 + 2]! * b[6 + c]! + (r === 3 ? b[9 + c]! : 0))
  return out
}
const det = (m: Mat) => m[0]! * (m[4]! * m[8]! - m[5]! * m[7]!) - m[1]! * (m[3]! * m[8]! - m[5]! * m[6]!) + m[2]! * (m[3]! * m[7]! - m[4]! * m[6]!)

interface Shape {
  verts: Float64Array
  index: Uint32Array
  paint: Partial<Record<PaintKind, Map<number, string>>>
  /** Standard 3MF colour per triangle (#RRGGBB), where it has one. */
  colors: Map<number, string>
  color?: string
}
interface Obj {
  name: string
  shape?: Shape
  components: { path?: string; id: string; m: Mat }[]
}

/** Every start tag `<name …>` between two places in the text. */
function tags(text: string, name: string, from: number, to: number, each: (tag: string, i: number) => void) {
  const open = `<${name}`
  let n = 0
  for (let i = text.indexOf(open, from); i >= 0 && i < to; i = text.indexOf(open, i + open.length)) {
    const after = text.charCodeAt(i + open.length)
    if (after > 47 && after !== 62) continue
    const end = text.indexOf('>', i)
    if (end < 0) return
    each(text.slice(i, end), n++)
  }
}

const hex = (c: string | undefined) => (c && /^#?[0-9a-f]{6}([0-9a-f]{2})?$/i.test(c.trim()) ? `#${c.trim().replace('#', '').slice(0, 6).toUpperCase()}` : undefined)

function readObjects(text: string, standardColors: boolean): Map<string, Obj> {
  const groups = new Map<string, (string | undefined)[]>()
  if (standardColors)
    for (const m of text.matchAll(/<((?:\w+:)?(?:basematerials|colorgroup))\b([^>]*)>([\s\S]*?)<\/\1>/g)) {
      const id = attr(` ${m[2]!}`, 'id')
      if (id) groups.set(id, [...m[3]!.matchAll(/<(?:\w+:)?(?:base|color)\b[^>]*>/g)].map((t) => hex(attr(t[0], 'displaycolor') ?? attr(t[0], 'color'))))
    }
  const out = new Map<string, Obj>()
  for (let i = text.indexOf('<object '); i >= 0; ) {
    const headEnd = text.indexOf('>', i)
    let end = text.indexOf('</object>', i)
    if (headEnd < 0) break
    if (end < 0) end = text.length
    const head = text.slice(i, headEnd)
    const id = attr(head, 'id')
    if (id) {
      const o: Obj = { name: unescape(attr(head, 'name') ?? ''), components: [] }
      const verts: number[] = []
      tags(text, 'vertex', headEnd, end, (t) => verts.push(Number(attr(t, 'x')), Number(attr(t, 'y')), Number(attr(t, 'z'))))
      if (verts.length) {
        const index: number[] = []
        const shape: Shape = { verts: Float64Array.from(verts), index: new Uint32Array(0), paint: {}, colors: new Map() }
        const pid = attr(head, 'pid')
        shape.color = pid ? groups.get(pid)?.[Number(attr(head, 'pindex') ?? 0)] : undefined
        const count = verts.length / 3
        let n = 0
        tags(text, 'triangle', headEnd, end, (t) => {
          const a = Number(attr(t, 'v1')), b = Number(attr(t, 'v2')), c = Number(attr(t, 'v3'))
          if (!(a >= 0 && b >= 0 && c >= 0 && a < count && b < count && c < count)) return
          index.push(a, b, c)
          for (const [kind, name] of PAINT_ATTRS) {
            const v = attr(t, name)
            if (v) (shape.paint[kind] ??= new Map()).set(n, v)
          }
          if (groups.size) {
            const p1 = attr(t, 'p1')
            const g = p1 !== undefined ? groups.get(attr(t, 'pid') ?? pid ?? '') : undefined
            const color = g?.[Number(p1)]
            if (color) shape.colors.set(n, color)
          }
          n++
        })
        shape.index = Uint32Array.from(index)
        o.shape = shape
      } else tags(text, 'component', headEnd, end, (t) => {
        const cid = attr(t, 'objectid')
        if (cid) o.components.push({ path: attr(t, 'p:path') ?? attr(t, 'path'), id: cid, m: matrix(attr(t, 'transform')) })
      })
      out.set(id, o)
    }
    i = text.indexOf('<object ', end)
  }
  return out
}

interface PartNote {
  name?: string
  type?: string
  extruder?: number
}
interface ObjectNote extends PartNote {
  parts: Map<string, PartNote>
  /** PrusaSlicer: volumes are ranges of the object's triangles. */
  volumes: (PartNote & { first: number; last: number })[]
}

const TYPES: Record<string, HelperKind> = {
  modifier_part: 'modifier', negative_part: 'negative', support_blocker: 'support-blocker', support_enforcer: 'support-enforcer',
  ParameterModifier: 'modifier', NegativeVolume: 'negative', SupportBlocker: 'support-blocker', SupportEnforcer: 'support-enforcer',
}

function readNotes(text: string) {
  const objects = new Map<string, ObjectNote>()
  const note = (body: string, into: PartNote) => {
    for (const m of body.matchAll(/<metadata\b[^>]*>/g)) {
      const k = attr(m[0], 'key')
      const v = unescape(attr(m[0], 'value') ?? '')
      if (k === 'name') into.name = v.slice(0, 120)
      else if (k === 'extruder') {
        const n = Number(v)
        if (Number.isInteger(n) && n >= 0 && n <= 64) into.extruder = n
      } else if (k === 'volume_type') into.type = v
      else if (k === 'modifier' && v === '1') into.type ??= 'ParameterModifier'
    }
  }
  for (const m of text.matchAll(/<object\b([^>]*)>([\s\S]*?)<\/object>/g)) {
    const id = attr(` ${m[1]!}`, 'id')
    if (!id) continue
    const o: ObjectNote = { parts: new Map(), volumes: [] }
    note(m[2]!.replace(/<(part|volume)\b[\s\S]*?<\/\1>/g, ''), o)
    for (const p of m[2]!.matchAll(/<(part|volume)\b([^>]*)>([\s\S]*?)<\/\1>/g)) {
      const head = ` ${p[2]!}`
      const n: PartNote = { type: attr(head, 'subtype') }
      note(p[3]!, n)
      if (p[1] === 'part') o.parts.set(attr(head, 'id') ?? '', n)
      else o.volumes.push({ ...n, first: Number(attr(head, 'firstid')), last: Number(attr(head, 'lastid')) })
    }
    objects.set(id, o)
  }
  const plates: { name: string; objects: { id: string; instance: number }[] }[] = []
  for (const m of text.matchAll(/<plate>([\s\S]*?)<\/plate>/g)) {
    const meta = (body: string, key: string) => {
      for (const t of body.matchAll(/<metadata\b[^>]*>/g)) if (attr(t[0], 'key') === key) return unescape(attr(t[0], 'value') ?? '')
      return undefined
    }
    const inst = [...m[1]!.matchAll(/<model_instance>([\s\S]*?)<\/model_instance>/g)].map((x) => ({ id: meta(x[1]!, 'object_id') ?? '', instance: Number(meta(x[1]!, 'instance_id') ?? 0) }))
    plates.push({ name: (meta(m[1]!.replace(/<model_instance>[\s\S]*?<\/model_instance>/g, ''), 'plater_name') ?? '').slice(0, 80), objects: inst })
  }
  return { objects, plates }
}

/** Filament colours and materials from the project's settings. */
function readFilaments(files: Record<string, Uint8Array>): { color?: string; material?: string }[] {
  const json = files['Metadata/project_settings.config']
  const list = (c: string[], m: string[]) => c.map((x, i) => ({ color: hex(x), material: (m[i] ?? '').replace(/"/g, '').slice(0, 40) }))
  if (json)
    try {
      const j = JSON.parse(strFromU8(json)) as Record<string, unknown>
      const arr = (v: unknown) => (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? v.split(';') : [])
      return list(arr(j.filament_colour), arr(j.filament_type))
    } catch {
      return []
    }
  const ini = files['Metadata/Slic3r_PE.config']
  if (ini) {
    const text = strFromU8(ini)
    const get = (k: string) => (new RegExp(`^;? ?${k} = (.*)$`, 'm').exec(text)?.[1] ?? '').replace(/["\r]/g, '').split(';')
    const own = get('extruder_colour')
    return list(get('filament_colour').map((c, i) => (hex(own[i]) ? own[i]! : c)), get('filament_type'))
  }
  return []
}

const NAMES = new Set(['Metadata/model_settings.config', 'Metadata/Slic3r_PE_model.config', 'Metadata/project_settings.config', 'Metadata/Slic3r_PE.config', '_rels/.rels'])

/** Reads a 3MF's filaments, paint, helper parts and plates. Null when it has none, or isn't one Boaty can follow. */
export function readSlicer3mf(bytes: Uint8Array): Slicer3mf | null {
  const files = unzipSync(bytes, { filter: (f) => NAMES.has(f.name) || /\.model$/i.test(f.name) })
  const root = Object.keys(files).find((n) => n.toLowerCase() === '3d/3dmodel.model')
  if (!root) return null
  const main = strFromU8(files[root]!)
  // Boaty's own files keep their parts' details elsewhere.
  if (/<metadata name="Application">Boaty<\/metadata>/.test(main.slice(0, 8192))) return null
  const unit = attr(/<model\b[^>]*>/.exec(main.slice(0, 16384))?.[0] ?? '', 'unit')
  if (unit && unit !== 'millimeter') return null

  const noteFile = files['Metadata/model_settings.config'] ?? files['Metadata/Slic3r_PE_model.config']
  const notes = noteFile ? readNotes(strFromU8(noteFile)) : { objects: new Map<string, ObjectNote>(), plates: [] }
  const said = readFilaments(files)
  const byPath = new Map<string, Map<string, Obj>>()
  const objectsIn = (path: string) => {
    let o = byPath.get(path)
    if (!o) {
      const name = Object.keys(files).find((n) => n.toLowerCase() === path.toLowerCase())
      byPath.set(path, (o = name ? readObjects(name === root ? main : strFromU8(files[name]!), !noteFile) : new Map()))
    }
    return o
  }

  // Standard colours become filaments in the order they are met.
  const standard: string[] = []
  const filamentOf = (c: string) => {
    let i = standard.indexOf(c)
    if (i < 0) i = standard.push(c) - 1
    return i + 1
  }

  const build = (id: string, m: Mat): ImportedObject | null => {
    const note = notes.objects.get(id)
    const base = note?.extruder || 1
    const solid: { tris: Float32Array; filament: number; name: string; paint: Partial<Record<PaintKind, Map<number, string>>> }[] = []
    const helpers: ImportedObject['helpers'] = []
    const add = (s: Shape, at: Mat, first: number, last: number, p: PartNote | undefined, name: string) => {
      const flip = det(at) < 0
      const n = Math.max(0, last - first + 1)
      const tris = new Float32Array(n * 9)
      for (let t = 0; t < n; t++)
        for (let k = 0; k < 3; k++) {
          const v = s.index[(first + t) * 3 + (flip && k ? 3 - k : k)]! * 3
          const x = s.verts[v]!, y = s.verts[v + 1]!, z = s.verts[v + 2]!
          for (let c = 0; c < 3; c++) tris[t * 9 + k * 3 + c] = x * at[c]! + y * at[3 + c]! + z * at[6 + c]! + at[9 + c]!
        }
      const kind = TYPES[p?.type ?? '']
      if (kind) {
        helpers.push({ name, kind, tris, ...(p?.extruder ? { filament: p.extruder } : {}) })
        return
      }
      const filament = p?.extruder || (s.color ? filamentOf(s.color) : base)
      const paint: Partial<Record<PaintKind, Map<number, string>>> = {}
      for (const [k, map] of Object.entries(s.paint) as [PaintKind, Map<number, string>][]) {
        const own = new Map<number, string>()
        for (const [t, code] of map) if (t >= first && t <= last) own.set(t - first, code)
        if (own.size) paint[k] = own
      }
      if (s.colors.size) {
        const own = (paint.color ??= new Map<number, string>())
        for (const [t, c] of s.colors) if (t >= first && t <= last) own.set(t - first, writePaint(filamentOf(c)))
      }
      if (flip)
        // Mirrored: the corners swap places, so a split triangle keeps only its main colour.
        for (const map of Object.values(paint)) for (const [t, code] of map) {
          const tree = readPaint(code)
          if (tree && typeof tree !== 'number') map.set(t, writePaint(paintStates(tree).most))
        }
      solid.push({ tris, filament, name, paint })
    }
    const walk = (oid: string, path: string, at: Mat, depth: number, p?: PartNote) => {
      const o = objectsIn(path).get(oid)
      if (!o || depth > 8) return
      if (o.shape) {
        const count = o.shape.index.length / 3
        const vols = note?.volumes.filter((v) => v.first >= 0 && v.last >= v.first && v.last < count) ?? []
        if (vols.length) for (const v of vols) add(o.shape, at, v.first, v.last, v, v.name || note!.name || o.name)
        else if (count) add(o.shape, at, 0, count - 1, p, p?.name || o.name || note?.name || 'Part')
      }
      for (const c of o.components) walk(c.id, c.path ? c.path.replace(/^\//, '') : path, then(c.m, at), depth + 1, note?.parts.get(c.id) ?? p)
    }
    walk(id, root, m, 0)
    if (!solid.length) return null
    const total = solid.reduce((n, s) => n + s.tris.length / 9, 0)
    const out: ImportedObject = { name: note?.name || objectsIn(root).get(id)?.name || solid[0]!.name || 'Part', tris: new Float32Array(total * 9), pieces: [], paint: {}, codes: {}, helpers }
    let from = 0
    for (const s of solid) {
      const n = s.tris.length / 9
      out.tris.set(s.tris, from * 9)
      for (const [k, map] of Object.entries(s.paint) as [PaintKind, Map<number, string>][])
        for (const [t, code] of map) {
          const tree = readPaint(code)
          if (tree === null || tree === 0) continue
          const flat = typeof tree === 'number' ? tree : paintStates(tree).most
          if (flat > 255) continue
          ;(out.paint[k] ??= new Uint8Array(total))[from + t] = flat
          if (typeof tree !== 'number') (out.codes[k] ??= {})[from + t] = code
        }
      const last = out.pieces.at(-1)
      // Neighbouring pieces of one filament can be one piece; the order between filaments matters where they overlap.
      if (last && last.filament === s.filament) last.count += n
      else out.pieces.push({ name: s.name || out.name, count: n, filament: s.filament })
      from += n
    }
    return out
  }

  const buildAt = main.lastIndexOf('<build')
  if (buildAt < 0) return null
  const seen = new Map<string, number>()
  const placed: { id: string; instance: number; object: ImportedObject }[] = []
  tags(main, 'item', buildAt, main.length, (t) => {
    const id = attr(t, 'objectid')
    if (!id || attr(t, 'printable') === '0') return
    const instance = seen.get(id) ?? 0
    seen.set(id, instance + 1)
    const object = build(id, matrix(attr(t, 'transform')))
    if (object) placed.push({ id, instance, object })
  })
  if (!placed.length) return null

  let plates: ImportedPlate[] = notes.plates
    .map((p, i) => ({ name: p.name || `Plate ${i + 1}`, objects: placed.filter((x) => p.objects.some((o) => o.id === x.id && o.instance === x.instance)).map((x) => x.object) }))
    .filter((p) => p.objects.length)
  const onPlate = new Set(plates.flatMap((p) => p.objects))
  const loose = placed.map((x) => x.object).filter((o) => !onPlate.has(o))
  if (!plates.length) plates = [{ name: 'Plate 1', objects: loose }]
  else if (loose.length) plates[0]!.objects.push(...loose)

  // Only the filaments in use, numbered from 1.
  const used = new Set<number>()
  for (const { object: o } of placed) {
    for (const p of o.pieces) used.add(p.filament)
    for (const h of o.helpers) if (h.filament) used.add(h.filament)
    for (const v of new Set(o.paint.color ?? [])) if (v) used.add(v)
    for (const code of Object.values(o.codes.color ?? {})) for (const s of paintStates(readPaint(code)!).used) used.add(s)
  }
  const order = [...used].sort((a, b) => a - b)
  const helpers = placed.some((x) => x.object.helpers.length)
  const painted = placed.some((x) => x.object.paint.supports || x.object.paint.seam || x.object.codes.supports || x.object.codes.seam)
  if (order.length < 2 && plates.length < 2 && !helpers && !painted) return null
  // More colours than Boaty can print (a textured model, say): the shape opens without them.
  if (order.length > MAX_FILAMENTS) return null
  const to = (n: number) => order.indexOf(n) + 1
  const seenArrays = new Set<object>()
  for (const { object: o } of placed) {
    if (seenArrays.has(o)) continue
    seenArrays.add(o)
    for (const p of o.pieces) p.filament = to(p.filament)
    for (const h of o.helpers) if (h.filament) h.filament = to(h.filament)
    if (o.paint.color) for (let i = 0; i < o.paint.color.length; i++) if (o.paint.color[i]) o.paint.color[i] = to(o.paint.color[i]!)
    for (const k of Object.keys(o.codes.color ?? {})) o.codes.color![Number(k)] = writePaint(mapPaint(readPaint(o.codes.color![Number(k)]!) as PaintTree, to))
  }
  return {
    plates,
    filaments: order.map((n) => ({ color: (standard.length ? standard[n - 1] : said[n - 1]?.color) ?? DEFAULTS[(n - 1) % DEFAULTS.length]!, material: said[n - 1]?.material ?? '' })),
  }
}
