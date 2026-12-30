// Builds the 3MF project Boaty hands to the slicing engine: each plate object with its own
// settings, painted supports / seams / colours, modifier parts and height ranges (variable layer
// heights travel as height ranges). Written in the engine's own project layout (the engine ignores
// per-object settings in projects from other programs). Pure (no Electron), so it runs in tests.
import type { PaintLayer, SliceObject } from '../../src/types/slicing'
import { writeZip } from '../zip.ts'
import { cleanCodes, mapPaint, paintStates, readPaint, writePaint } from '../../src/engine/paintCode.ts'

/** Triangle attribute the engine reads for each paint layer. */
const PAINT_ATTR: Record<PaintLayer, string> = {
  supports: 'paint_supports',
  seam: 'paint_seam',
  color: 'paint_color',
}

/**
 * The engine's code for a whole (unsplit) painted triangle. States 1 and 2 fit in one hex digit;
 * higher states (filament 3 and up) take a marker digit and a second one.
 */
export function paintCode(state: number): string {
  if (!(state > 0)) return ''
  if (state < 3) return (state << 2).toString(16).toUpperCase()
  let n = state - 3
  const digits = ['C']
  while (n >= 15) {
    digits.unshift('F')
    n -= 15
  }
  digits.unshift(n.toString(16).toUpperCase())
  return digits.join('')
}

const SUBTYPE = {
  part: 'normal_part',
  modifier: 'modifier_part',
  'support-blocker': 'support_blocker',
  'support-enforcer': 'support_enforcer',
  negative: 'negative_part',
} as const

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const num = (n: number) => (Number.isFinite(n) ? +n.toFixed(5) : 0).toString()
/** Engine keys are lower-case words; anything else is dropped rather than written into the project. */
const KEY = /^[a-z][a-z0-9_]{1,80}$/
const BLOCKED = new Set(['post_process', 'inherits', 'name', 'from', 'version', 'compatible_printers', 'compatible_prints', 'matrix', 'source_file'])
export const cleanSettings = (s: Record<string, string> | undefined): [string, string][] =>
  Object.entries(s ?? {}).filter(([k, v]) => KEY.test(k) && !BLOCKED.has(k) && typeof v === 'string' && v.length < 2000)

interface Volume {
  name: string
  type: keyof typeof SUBTYPE
  tris: Float32Array
  paint?: SliceObject['paint']
  codes?: SliceObject['codes']
  /** The first triangle's number in the object, which `paint` and `codes` count from. */
  from?: number
  settings: [string, string][]
}

const NS =
  'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:BambuStudio="http://schemas.bambulab.com/package/2021" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" requiredextensions="p"'
const IDENTITY = '1 0 0 0 1 0 0 0 1 0 0 0'
const IDENTITY4 = '1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1'
/** The engine only reads per-object settings from projects that say they come from it. */
const APPLICATION = 'OrcaSlicer-2.5.2'

/**
 * Corners shared by neighbouring triangles are written once and referenced by index: the engine
 * takes a project's mesh as indexed, so an unwelded triangle soup reaches it with every edge open
 * and slices into gaps ("empty layers") on ordinary models.
 */
function meshXml(v: Volume, cx: number, cy: number): string {
  const n = Math.floor(v.tris.length / 9)
  const verts: string[] = []
  const index = new Map<string, number>()
  const tris: string[] = []
  for (let t = 0; t < n; t++) {
    const ids: number[] = []
    for (let k = 0; k < 3; k++) {
      const p = t * 9 + k * 3
      const xml = `<vertex x="${num(v.tris[p]! - cx)}" y="${num(v.tris[p + 1]! - cy)}" z="${num(v.tris[p + 2]!)}"/>`
      let id = index.get(xml)
      if (id === undefined) {
        id = verts.length
        index.set(xml, id)
        verts.push(xml)
      }
      ids.push(id)
    }
    let attrs = ''
    if (v.paint || v.codes) {
      const at = t + (v.from ?? 0)
      for (const layer of Object.keys(PAINT_ATTR) as PaintLayer[]) {
        const code = v.codes?.[layer]?.[at] ?? paintCode(v.paint?.[layer]?.[at] ?? 0)
        if (code) attrs += ` ${PAINT_ATTR[layer]}="${code}"`
      }
    }
    tris.push(`<triangle v1="${ids[0]}" v2="${ids[1]}" v3="${ids[2]}"${attrs}/>`)
  }
  return `<mesh><vertices>${verts.join('')}</vertices><triangles>${tris.join('')}</triangles></mesh>`
}

/** The object's own volumes: one, or one for each piece with its own filament. */
function solidVolumes(o: SliceObject): Volume[] {
  if (!o.pieces?.length) return [{ name: o.name, type: 'part', tris: o.tris, paint: o.paint, codes: o.codes, settings: [] }]
  let from = 0
  return o.pieces.map((p) => {
    const v: Volume = { name: p.name || o.name, type: 'part', tris: o.tris.subarray(from * 9, (from + p.count) * 9), paint: o.paint, codes: o.codes, from, settings: [['extruder', String(p.filament)]] }
    from += p.count
    return v
  })
}

/** Every filament number an object prints with. */
function filamentsOf(o: SliceObject): Set<number> {
  const seen = new Set<number>(o.pieces?.length ? o.pieces.map((p) => p.filament) : [o.filament ?? 1])
  if (o.paint?.color) for (const v of new Set(o.paint.color)) if (v) seen.add(v)
  for (const code of new Set(Object.values(o.codes?.color ?? {}))) for (const v of paintStates(readPaint(code) ?? 0).used) seen.add(v)
  for (const x of [...(o.modifiers ?? []), ...(o.ranges ?? [])]) if (Number(x.settings.extruder) > 0) seen.add(Number(x.settings.extruder))
  return seen
}

/**
 * Writes the project. `offset` moves the plate centre onto the printer's bed centre.
 * Each object's vertices are stored around its own footprint centre.
 */
export function buildProject3mf(objects: SliceObject[], offset: [number, number]): Buffer {
  const files: { name: string; data: string }[] = []
  const top: string[] = []
  const items: string[] = []
  const rels: string[] = []
  const config: string[] = ['<?xml version="1.0" encoding="UTF-8"?>', '<config>']
  const ranges: string[] = []
  let nextId = 1
  objects.forEach((o, oi) => {
    const volumes: Volume[] = [
      ...solidVolumes(o),
      ...(o.modifiers ?? [])
        .filter((m) => m.tris.length >= 9)
        .map((m) => ({ name: m.name, type: m.kind, tris: m.tris, settings: cleanSettings(m.settings) })),
    ]
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
    for (let i = 0; i < o.tris.length; i += 3) {
      const x = o.tris[i]!, y = o.tris[i + 1]!
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
    const cx = (minX + maxX) / 2
    const cy = (minY + maxY) / 2
    const path = `3D/Objects/object_${oi + 1}.model`
    const partIds = volumes.map(() => nextId++)
    const objId = nextId++
    files.push({
      name: path,
      data: `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" ${NS}><metadata name="BambuStudio:3mfVersion">1</metadata><resources>${volumes
        .map((v, i) => `<object id="${partIds[i]}" type="model">${meshXml(v, cx, cy)}</object>`)
        .join('')}</resources><build/></model>`,
    })
    rels.push(`<Relationship Target="/${path}" Id="rel-${oi + 1}" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>`)
    top.push(
      `<object id="${objId}" type="model"><components>${partIds.map((pid) => `<component p:path="/${path}" objectid="${pid}" transform="${IDENTITY}"/>`).join('')}</components></object>`,
    )
    items.push(`<item objectid="${objId}" transform="1 0 0 0 1 0 0 0 1 ${num(cx + offset[0])} ${num(cy + offset[1])} 0" printable="1"/>`)
    config.push(
      ` <object id="${objId}">`,
      `  <metadata key="name" value="${esc(o.name)}"/>`,
      `  <metadata key="extruder" value="${Math.max(1, Math.round(o.pieces?.[0]?.filament ?? o.filament ?? 1))}"/>`,
      ...cleanSettings(o.settings).map(([k, v]) => `  <metadata key="${k}" value="${esc(v)}"/>`),
      ...volumes.flatMap((v, i) => [
        `  <part id="${partIds[i]}" subtype="${SUBTYPE[v.type]}">`,
        `   <metadata key="name" value="${esc(v.name)}"/>`,
        `   <metadata key="matrix" value="${IDENTITY4}"/>`,
        ...v.settings.map(([k, val]) => `   <metadata key="${k}" value="${esc(val)}"/>`),
        '   <mesh_stat edges_fixed="0" degenerate_facets="0" facets_removed="0" facets_reversed="0" backwards_edges="0"/>',
        '  </part>',
      ]),
      ' </object>',
    )
    // Ranges are numbered by object order (not the file's object ids); a plate block would shift the plate.
    const rs = (o.ranges ?? []).filter((r) => r.to > r.from)
    if (rs.length) {
      ranges.push(` <object id="${oi + 1}">`)
      for (const r of rs) {
        ranges.push(`  <range min_z="${num(r.from)}" max_z="${num(r.to)}">`)
        const set = cleanSettings(r.settings)
        if (!set.some(([k]) => k === 'extruder')) ranges.push('   <option opt_key="extruder">0</option>')
        if (!set.some(([k]) => k === 'layer_height')) ranges.push('   <option opt_key="layer_height">0</option>')
        for (const [k, v] of set) ranges.push(`   <option opt_key="${k}">${esc(v)}</option>`)
        ranges.push('  </range>')
      }
      ranges.push(' </object>')
    }
  })
  config.push('</config>')
  files.unshift(
    {
      name: '[Content_Types].xml',
      data: '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/><Default Extension="png" ContentType="image/png"/></Types>',
    },
    {
      name: '_rels/.rels',
      data: '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>',
    },
    {
      name: '3D/3dmodel.model',
      data: `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" ${NS}><metadata name="Application">${APPLICATION}</metadata><metadata name="BambuStudio:3mfVersion">1</metadata><resources>${top.join('')}</resources><build>${items.join('')}</build></model>`,
    },
    {
      name: '3D/_rels/3dmodel.model.rels',
      data: `<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`,
    },
  )
  files.push({ name: 'Metadata/model_settings.config', data: config.join('\n') })
  if (ranges.length) files.push({ name: 'Metadata/layer_config_ranges.xml', data: `<?xml version="1.0" encoding="utf-8"?>\n<objects>\n${ranges.join('\n')}\n</objects>` })
  return writeZip(files)
}

const MAX_TRIANGLES = 6_000_000

/** Checks a plate sent from the window: typed arrays of the right shape and sane sizes only. */
export function validObjects(raw: unknown): SliceObject[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 500) return null
  let total = 0
  const okTris = (t: unknown): t is Float32Array => t instanceof Float32Array && t.length >= 9 && t.length % 9 === 0
  const out: SliceObject[] = []
  for (const o of raw as SliceObject[]) {
    if (!o || typeof o !== 'object' || !okTris(o.tris)) return null
    const n = o.tris.length / 9
    total += n
    for (const v of o.tris) if (!Number.isFinite(v)) return null
    const paint: SliceObject['paint'] = {}
    for (const layer of ['supports', 'seam', 'color'] as const) {
      const p = o.paint?.[layer]
      if (p instanceof Uint8Array && p.length === n) paint[layer] = p
    }
    const modifiers = (Array.isArray(o.modifiers) ? o.modifiers : []).filter(
      (m) => m && okTris(m.tris) && ['modifier', 'support-blocker', 'support-enforcer', 'negative'].includes(m.kind),
    )
    for (const m of modifiers) total += m.tris.length / 9
    if (total > MAX_TRIANGLES) return null
    const pieces = (Array.isArray(o.pieces) ? o.pieces : []).filter((p) => p && Number.isInteger(p.count) && p.count > 0 && Number.isInteger(p.filament) && p.filament >= 1 && p.filament <= 16)
    out.push({
      name: String(o.name ?? 'Part').slice(0, 120),
      tris: o.tris,
      paint,
      ...(pieces.length && pieces.length <= 2000 && pieces.reduce((k, p) => k + p.count, 0) === n ? { pieces: pieces.map((p) => ({ name: String(p.name ?? '').slice(0, 120), count: p.count, filament: p.filament })) } : {}),
      codes: cleanCodes(o.codes, n),
      filament: Number.isInteger(o.filament) && o.filament! >= 1 && o.filament! <= 16 ? o.filament : undefined,
      settings: Object.fromEntries(cleanSettings(o.settings)),
      modifiers: modifiers.map((m) => ({ name: String(m.name ?? 'Modifier').slice(0, 120), kind: m.kind, tris: m.tris, settings: Object.fromEntries(cleanSettings(m.settings)) })),
      ranges: (Array.isArray(o.ranges) ? o.ranges : [])
        .filter((r) => r && Number.isFinite(r.from) && Number.isFinite(r.to) && r.to > r.from && r.from >= 0)
        .slice(0, 200)
        .map((r) => ({ from: r.from, to: r.to, settings: Object.fromEntries(cleanSettings(r.settings)) })),
    })
  }
  return out
}

/** Centre of the printer's bed polygon, from resolved engine settings. */
export function bedPolygon(s: Record<string, string>): [number, number] | null {
  const pts = (s.printable_area ?? '')
    .split(',')
    .map((p) => p.split('x').map(Number))
    .filter((p) => p.length === 2 && p.every(Number.isFinite))
  if (pts.length < 3) return null
  const xs = pts.map((p) => p[0]!)
  const ys = pts.map((p) => p[1]!)
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]
}

/** Highest filament number the plate uses (painted colours included). */
export function maxFilament(o: SliceObject): number {
  return Math.min(16, Math.max(1, ...filamentsOf(o)))
}

/** The same plate with its filaments numbered 1, 2, 3… in the order of `used`. */
export function renumber(objects: SliceObject[], used: number[]): SliceObject[] {
  const to = (n: number) => Math.max(1, used.indexOf(n) + 1)
  const settings = (s: Record<string, string>) => (Number(s.extruder) > 0 ? { ...s, extruder: String(to(Number(s.extruder))) } : s)
  return objects.map((o) => ({
    ...o,
    filament: to(o.filament ?? 1),
    ...(o.pieces ? { pieces: o.pieces.map((p) => ({ ...p, filament: to(p.filament) })) } : {}),
    ...(o.paint?.color ? { paint: { ...o.paint, color: o.paint.color.map((v) => (v ? to(v) : 0)) } } : {}),
    ...(o.codes?.color ? { codes: { ...o.codes, color: Object.fromEntries(Object.entries(o.codes.color).map(([t, c]) => [t, writePaint(mapPaint(readPaint(c)!, to))])) } } : {}),
    modifiers: o.modifiers?.map((m) => ({ ...m, settings: settings(m.settings) })),
    ranges: o.ranges?.map((r) => ({ ...r, settings: settings(r.settings) })),
  }))
}

/** The filament numbers a plate prints with, lowest first. */
export const filamentList = (objects: SliceObject[]) => [...new Set(objects.flatMap((o) => [...filamentsOf(o)]))].sort((a, b) => a - b)

/** How many different filaments the plate prints with. */
export function filamentsUsed(objects: SliceObject[]): number {
  const seen = new Set<number>()
  for (const o of objects) for (const v of filamentsOf(o)) seen.add(v)
  return seen.size
}

/** True when supports are off but the plate asks for them somewhere (painted or an enforcer part). */
export function wantsPaintedSupportOnly(objects: SliceObject[], overrides: { supports?: string; extra?: Record<string, string> }, presetSupports: boolean): boolean {
  const off = overrides.supports === 'off' || (overrides.supports === undefined && (overrides.extra?.enable_support ?? (presetSupports ? '1' : '0')) !== '1')
  if (!off) return false
  return objects.some((o) => o.paint?.supports?.some((v) => v === 1) || Object.values(o.codes?.supports ?? {}).some((c) => paintStates(readPaint(c) ?? 0).used.has(1)) || o.modifiers?.some((m) => m.kind === 'support-enforcer'))
}
