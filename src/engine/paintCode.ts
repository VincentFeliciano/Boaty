// Paint inside one triangle, as slicers store it in 3MF files (PrusaSlicer, Bambu Studio, OrcaSlicer).
// A triangle is either one state (0 none, else a filament number, or support/seam paint), or split
// along its sides into 2 to 4 triangles, each painted or split again. The text is hex, last digit first.

export type PaintTree = number | { split: number; children: PaintTree[] }

const MAX_NODES = 200_000

/** Reads a paint code. Null when it is damaged. */
export function readPaint(code: string): PaintTree | null {
  let at = code.length - 1
  let nodes = 0
  let bad = false
  const next = () => {
    const n = at < 0 ? NaN : parseInt(code[at--]!, 16)
    if (!(n >= 0)) bad = true
    return n || 0
  }
  const node = (depth: number): PaintTree => {
    if (++nodes > MAX_NODES || depth > 40) bad = true
    if (bad) return 0
    const c = next()
    const sides = c & 3
    if (!sides) {
      if (c >> 2 < 3) return c >> 2
      const n = next()
      return n === 15 ? next() + 18 : n + 3
    }
    if (sides !== 3 && c >> 2 === 3) bad = true
    const children: PaintTree[] = Array(sides + 1).fill(0)
    for (let i = sides; i >= 0 && !bad; i--) children[i] = node(depth + 1)
    return { split: c, children }
  }
  const t = node(0)
  return bad ? null : t
}

export function writePaint(t: PaintTree): string {
  const out: string[] = []
  const put = (n: number) => out.push(n.toString(16).toUpperCase())
  const node = (x: PaintTree) => {
    if (typeof x === 'number') {
      if (x < 3) put(x << 2)
      else {
        put(12)
        if (x <= 17) put(x - 3)
        else {
          put(15)
          put(x - 18)
        }
      }
      return
    }
    put(x.split)
    for (let i = x.children.length - 1; i >= 0; i--) node(x.children[i]!)
  }
  node(t)
  return out.reverse().join('')
}

/** The same paint with its states renumbered. */
export const mapPaint = (t: PaintTree, to: (state: number) => number): PaintTree =>
  typeof t === 'number' ? (t ? to(t) : 0) : { split: t.split, children: t.children.map((c) => mapPaint(c, to)) }

type P = [number, number, number]
const mid = (a: P, b: P): P => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]

/** Every painted piece of a triangle, with its corners. */
export function paintedPieces(t: PaintTree, a: P, b: P, c: P, each: (state: number, a: P, b: P, c: P) => void) {
  if (typeof t === 'number') {
    if (t) each(t, a, b, c)
    return
  }
  const sides = t.split & 3
  const s = sides === 3 ? 0 : t.split >> 2
  const v = [a, b, c]
  const v0 = v[s % 3]!, v1 = v[(s + 1) % 3]!, v2 = v[(s + 2) % 3]!
  const go = (i: number, x: P, y: P, z: P) => paintedPieces(t.children[i]!, x, y, z, each)
  if (sides === 1) {
    const m = mid(v1, v2)
    go(0, v0, v1, m)
    go(1, m, v2, v0)
  } else if (sides === 2) {
    const m = mid(v0, v1), n = mid(v0, v2)
    go(0, v0, m, n)
    go(1, m, v1, n)
    go(2, v1, v2, n)
  } else {
    const m = mid(v0, v1), n = mid(v1, v2), o = mid(v2, v0)
    go(0, v0, m, o)
    go(1, m, v1, n)
    go(2, n, v2, o)
    go(3, m, n, o)
  }
}

/** The states used, and the one that covers the most area (0 counts as unpainted). */
export function paintStates(t: PaintTree): { used: Set<number>; most: number } {
  const area = new Map<number, number>()
  const walk = (x: PaintTree, share: number) => {
    if (typeof x === 'number') area.set(x, (area.get(x) ?? 0) + share)
    else {
      const parts = x.children.length === 2 ? [0.5, 0.5] : x.children.length === 3 ? [0.25, 0.25, 0.5] : [0.25, 0.25, 0.25, 0.25]
      x.children.forEach((c, i) => walk(c, share * parts[i]!))
    }
  }
  walk(t, 1)
  let most = 0
  let best = -1
  for (const [s, a] of area) if (a > best) [most, best] = [s, a]
  return { used: new Set([...area.keys()].filter((s) => s > 0)), most }
}

/** Checks paint codes from a file or the window: known layers, triangles that exist, readable codes. */
export function cleanCodes(raw: unknown, triangles: number): Partial<Record<'color' | 'supports' | 'seam', Record<number, string>>> | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const out: Partial<Record<'color' | 'supports' | 'seam', Record<number, string>>> = {}
  for (const layer of ['color', 'supports', 'seam'] as const) {
    const from = (raw as Record<string, unknown>)[layer]
    if (!from || typeof from !== 'object') continue
    const own: Record<number, string> = {}
    let any = false
    for (const [k, code] of Object.entries(from)) {
      const t = Number(k)
      if (!Number.isInteger(t) || t < 0 || t >= triangles || typeof code !== 'string' || !/^[0-9A-F]{1,60000}$/.test(code) || readPaint(code) === null) continue
      own[t] = code
      any = true
    }
    if (any) out[layer] = own
  }
  return Object.keys(out).length ? out : undefined
}
