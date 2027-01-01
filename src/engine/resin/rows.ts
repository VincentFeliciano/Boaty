// One resin layer as spans per pixel row (sub-pixel x, rows in order), and the two whole-layer
// operations that need neighbouring rows: XY compensation (growing or shrinking every outline by
// a distance) and blur (softening edges into grey). Pure, so tests can check them.

/** Inside spans of one layer: row r's spans are xs[start[r]..start[r+1]) as (a, b) pairs. */
export class LayerRows {
  xs = new Float64Array(2048)
  n = 0
  start: Int32Array
  private row = -1
  readonly rows: number
  constructor(rows: number) {
    this.rows = rows
    this.start = new Int32Array(rows + 1)
  }
  reset() {
    this.n = 0
    this.row = -1
  }
  /** Moves to row r (rows are filled in order). */
  at(r: number) {
    while (this.row < r) this.start[++this.row] = this.n
  }
  push(a: number, b: number) {
    if (!(b > a)) return
    if (this.n + 2 > this.xs.length) {
      const next = new Float64Array(this.xs.length * 2)
      next.set(this.xs)
      this.xs = next
    }
    this.xs[this.n++] = a
    this.xs[this.n++] = b
  }
  end() {
    this.at(this.rows)
  }
  /** Row r's spans as a plain list [a0, b0, a1, b1, …]. */
  get(r: number, out: number[] = []): number[] {
    out.length = 0
    if (r < 0 || r >= this.rows) return out
    for (let i = this.start[r]!; i < this.start[r + 1]!; i++) out.push(this.xs[i]!)
    return out
  }
}

/** Sorts and joins overlapping intervals in place ([a, b, a, b, …]). */
export function mergePairs(v: number[]) {
  if (v.length <= 2) return v
  const idx: number[] = []
  for (let i = 0; i < v.length; i += 2) idx.push(i)
  idx.sort((i, j) => v[i]! - v[j]!)
  const out: number[] = []
  for (const i of idx) {
    const a = v[i]!
    const b = v[i + 1]!
    if (out.length && a <= out[out.length - 1]!) out[out.length - 1] = Math.max(out[out.length - 1]!, b)
    else out.push(a, b)
  }
  v.length = 0
  v.push(...out)
  return v
}

/**
 * Grows (r > 0) or shrinks (r < 0) every outline by |r|: rx pixels across, ry rows down, as a
 * round brush. Shrinking grows the empty space instead, so thin walls and small holes behave as
 * they would on the printer.
 */
export function offsetRows(src: LayerRows, rx: number, ry: number, width: number, grow: boolean): LayerRows {
  const out = new LayerRows(src.rows)
  const ky = Math.floor(Math.abs(ry))
  const reach: number[] = []
  for (let dy = -ky; dy <= ky; dy++) reach.push(Math.abs(rx) * Math.sqrt(Math.max(0, 1 - (dy / Math.max(Math.abs(ry), 1e-9)) * (dy / Math.max(Math.abs(ry), 1e-9)))))
  const lo = -Math.abs(rx) - 4
  const hi = width + Math.abs(rx) + 4
  const row: number[] = []
  const acc: number[] = []
  /** The row's spans, or the gaps between them when shrinking. */
  const shape = (r: number, into: number[]) => {
    src.get(r, row)
    into.length = 0
    if (grow) {
      into.push(...row)
      return into
    }
    let x = lo
    for (let i = 0; i < row.length; i += 2) {
      if (row[i]! > x) into.push(x, row[i]!)
      x = Math.max(x, row[i + 1]!)
    }
    if (x < hi) into.push(x, hi)
    return into
  }
  const tmp: number[] = []
  for (let r = 0; r < src.rows; r++) {
    acc.length = 0
    for (let dy = -ky; dy <= ky; dy++) {
      const w = reach[dy + ky]!
      shape(r + dy, tmp)
      for (let i = 0; i < tmp.length; i += 2) acc.push(tmp[i]! - w, tmp[i + 1]! + w)
    }
    mergePairs(acc)
    out.at(r)
    if (grow) {
      for (let i = 0; i < acc.length; i += 2) out.push(Math.max(0, acc[i]!), Math.min(width, acc[i + 1]!))
    } else {
      // Back from grown gaps to what is left solid.
      let x = 0
      for (let i = 0; i < acc.length; i += 2) {
        if (acc[i]! > x) out.push(x, Math.min(width, acc[i]!))
        x = Math.max(x, acc[i + 1]!)
        if (x >= width) break
      }
      if (x < width) out.push(x, width)
    }
  }
  out.end()
  return out
}

/** How much of [x0, x1) the spans cover, starting the search at `from` (returned advanced). */
function covered(sp: number[], x0: number, x1: number, from: { i: number }) {
  while (from.i < sp.length && sp[from.i + 1]! <= x0) from.i += 2
  let c = 0
  for (let i = from.i; i < sp.length && sp[i]! < x1; i += 2) c += Math.max(0, Math.min(x1, sp[i + 1]!) - Math.max(x0, sp[i]!))
  return c
}

/**
 * Row r blurred with a (2b+1)-pixel box over rows r-b..r+b: runs of [length, value 0–255] across
 * the row. Only pixels near an edge are worked out one by one; long stretches come out as one run.
 */
export function blurRow(src: LayerRows, r: number, b: number, width: number, levels = 0): number[] {
  const near: number[][] = []
  for (let dy = -b; dy <= b; dy++) near.push(src.get(r + dy))
  // Pixels whose window holds an edge in any of the rows.
  const zones: number[] = []
  for (const sp of near) for (const e of sp) zones.push(Math.floor(e) - b - 1, Math.floor(e) + b + 2)
  mergePairs(zones)
  const norm = 1 / ((2 * b + 1) * (2 * b + 1))
  const ptrs = near.map(() => ({ i: 0 }))
  const value = (x: number) => {
    let c = 0
    for (let k = 0; k < near.length; k++) c += covered(near[k]!, x - b, x + b + 1, ptrs[k]!)
    const v = Math.min(1, c * norm)
    return levels > 1 ? Math.round((Math.round(v * levels) * 255) / levels) : Math.round(v * 255)
  }
  const runs: number[] = []
  const put = (len: number, v: number) => {
    if (len <= 0) return
    if (runs.length && runs[runs.length - 1] === v) runs[runs.length - 2]! += len
    else runs.push(len, v)
  }
  let x = 0
  for (let z = 0; z <= zones.length && x < width; z += 2) {
    const za = z < zones.length ? Math.max(0, zones[z]!) : width
    const zb = z < zones.length ? Math.min(width, zones[z + 1]!) : width
    // Between zones the value is the same all the way: work it out once.
    if (za > x) {
      const v = value(x)
      put(za - x, v)
      x = za
    }
    for (; x < zb; x++) put(1, value(x))
  }
  if (x < width) put(width - x, value(x))
  return runs
}

/** Copies `src` into `dst` (same row count). */
export function copyRows(src: LayerRows, dst: LayerRows) {
  if (dst.xs.length < src.n) dst.xs = new Float64Array(Math.max(src.n, dst.xs.length * 2))
  dst.xs.set(src.xs.subarray(0, src.n))
  dst.n = src.n
  dst.start.set(src.start)
}

/** Where `a` and every one of `others` are all solid, row by row, into `out`. Spans must be sorted. */
export function intersectRows(a: LayerRows, others: LayerRows[], out: LayerRows) {
  out.reset()
  let cur: number[] = [], next: number[] = []
  const tmp: number[] = []
  for (let r = 0; r < a.rows; r++) {
    out.at(r)
    a.get(r, cur)
    for (const o of others) {
      if (!cur.length) break
      o.get(r, tmp)
      next.length = 0
      let i = 0, j = 0
      while (i < cur.length && j < tmp.length) {
        const lo = Math.max(cur[i]!, tmp[j]!), hi = Math.min(cur[i + 1]!, tmp[j + 1]!)
        if (hi > lo) next.push(lo, hi)
        if (cur[i + 1]! < tmp[j + 1]!) i += 2
        else j += 2
      }
      ;[cur, next] = [next, cur]
    }
    for (let i = 0; i < cur.length; i += 2) out.push(cur[i]!, cur[i + 1]!)
  }
  out.end()
}
