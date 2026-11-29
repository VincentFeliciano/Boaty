// three.js's PLY loader reads "face" lists only. Older scans (the Stanford ones, igea.ply…) store
// their surface as one "tristrips" list instead, and opened as a point cloud. This reads that list
// and turns it into triangles over the vertices the loader already read.

const SIZES: Record<string, number> = {
  char: 1, int8: 1, uchar: 1, uint8: 1,
  short: 2, int16: 2, ushort: 2, uint16: 2,
  int: 4, int32: 4, uint: 4, uint32: 4, float: 4, float32: 4,
  double: 8, float64: 8,
}

interface Prop {
  type: string
  list?: { count: string; item: string }
}
interface Element {
  name: string
  count: number
  props: Prop[]
}

function parseHeader(bytes: Uint8Array): { format: string; elements: Element[]; start: number } | null {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 64 * 1024)))
  const end = /end_header\r?\n/.exec(head)
  if (!head.startsWith('ply') || !end) return null
  let format = ''
  const elements: Element[] = []
  for (const line of head.slice(0, end.index).split(/\r?\n/)) {
    const w = line.trim().split(/\s+/)
    if (w[0] === 'format') format = w[1] ?? ''
    else if (w[0] === 'element') elements.push({ name: w[1] ?? '', count: Number(w[2]), props: [] })
    else if (w[0] === 'property' && elements.length) {
      const el = elements[elements.length - 1]!
      if (w[1] === 'list') el.props.push({ type: 'list', list: { count: w[2]!, item: w[3]! } })
      else el.props.push({ type: w[1]! })
    }
  }
  return { format, elements, start: end.index + end[0].length }
}

/** Reads a binary number of a PLY type at `at`. */
function readNum(view: DataView, at: number, type: string, little: boolean): number {
  switch (SIZES[type]) {
    case 1:
      return type.startsWith('u') ? view.getUint8(at) : view.getInt8(at)
    case 2:
      return type.startsWith('u') ? view.getUint16(at, little) : view.getInt16(at, little)
    case 4:
      if (type.startsWith('float')) return view.getFloat32(at, little)
      return type.startsWith('u') ? view.getUint32(at, little) : view.getInt32(at, little)
    default:
      return view.getFloat64(at, little)
  }
}

/** Strips (with -1 between them) to triangles, keeping the winding of each. */
export function stripsToTriangles(strip: ArrayLike<number>, out: number[] = []): number[] {
  let run = 0
  for (let i = 0; i < strip.length; i++) {
    if (strip[i]! < 0) {
      run = 0
      continue
    }
    run++
    if (run < 3) continue
    const a = strip[i - 2]!, b = strip[i - 1]!, c = strip[i]!
    if (a === b || b === c || a === c) continue
    // Every other triangle of a strip is wound the other way round.
    if (run % 2 === 1) out.push(a, b, c)
    else out.push(b, a, c)
  }
  return out
}

/**
 * Triangle indices from a PLY file's "tristrips" element, or null when it has none (or a layout
 * this does not understand).
 */
export function plyTristripIndices(data: Uint8Array): number[] | null {
  const h = parseHeader(data)
  if (!h || !h.elements.some((e) => e.name === 'tristrips')) return null
  try {
    if (h.format === 'ascii') {
      const lines = new TextDecoder('latin1').decode(data.subarray(h.start)).split(/\r?\n/)
      let row = 0
      for (const el of h.elements) {
        if (el.name !== 'tristrips') {
          row += el.count
          continue
        }
        const out: number[] = []
        for (let k = 0; k < el.count; k++) {
          const nums = (lines[row + k] ?? '').trim().split(/\s+/).map(Number)
          stripsToTriangles(nums.slice(1, 1 + (nums[0] ?? 0)), out)
        }
        return out
      }
      return null
    }
    const little = h.format === 'binary_little_endian'
    if (!little && h.format !== 'binary_big_endian') return null
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
    let at = h.start
    for (const el of h.elements) {
      const strips = el.name === 'tristrips'
      const out: number[] = []
      for (let k = 0; k < el.count; k++) {
        for (const p of el.props) {
          if (!p.list) {
            const size = SIZES[p.type]
            if (!size) return null
            at += size
            continue
          }
          const cs = SIZES[p.list.count], is = SIZES[p.list.item]
          if (!cs || !is) return null
          const n = readNum(view, at, p.list.count, little)
          at += cs
          if (strips) {
            const list = new Array<number>(n)
            for (let i = 0; i < n; i++) list[i] = readNum(view, at + i * is, p.list.item, little)
            stripsToTriangles(list, out)
          }
          at += n * is
        }
      }
      if (strips) return out
    }
    return null
  } catch {
    return null
  }
}
