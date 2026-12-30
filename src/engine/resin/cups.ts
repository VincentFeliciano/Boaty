// Finds hollows that cause trouble in resin printing: suction cups (a hollow sealed against the film
// while it prints, which pulls like a plunger) and sealed hollows that keep liquid resin inside.
// Fed one layer at a time with the lit spans, in print order.

import type { LayerGaps } from './geo.ts'

/** Lit pixel spans of one layer, [a, b) per row, rows in order. */
export interface LayerSpans {
  a: Int32Array
  b: Int32Array
  rowStart: Int32Array
}

export interface ResinCup {
  /** `cup`: sealed while printing, opens later. `trapped`: never opens. */
  kind: 'cup' | 'trapped'
  from: number
  to: number
  /** Centre (pixels), largest layer area and sealed volume. */
  col: number
  row: number
  /** A spot just inside it, on the layer where it starts (pixels). */
  atCol: number
  atRow: number
  areaMm2: number
  volumeMm3: number
}

interface Region {
  parent: number
  open: boolean
  /** Touches the first layer: sealed by the plate, so it opens when the print comes off. */
  plate: boolean
  from: number
  to: number
  px: number
  peak: number
  sc: number
  sr: number
  /** Middle of the widest gap on its first layer. */
  ac: number
  ar: number
  aw: number
}

/** A sealed hollow smaller than this doesn't pull hard enough, or hold enough resin, to matter. */
const MIN_AREA = 12
const MIN_VOLUME = 12
const MIN_DEPTH = 1

export class CupFinder {
  private regions: Region[] = []
  private prevA: number[] = []
  private prevB: number[] = []
  private prevId: number[] = []
  private prevRow: Int32Array
  private live = new Set<number>()
  private found: ResinCup[] = []
  private width: number
  private rows: number
  private pxArea: number
  private h: number
  constructor(width: number, rows: number, pxArea: number, layerHeight: number) {
    this.width = width
    this.rows = rows
    this.pxArea = pxArea
    this.h = layerHeight
    this.prevRow = new Int32Array(rows + 1)
  }
  private find(i: number) {
    while (this.regions[i]!.parent !== i) {
      this.regions[i]!.parent = this.regions[this.regions[i]!.parent]!.parent
      i = this.regions[i]!.parent
    }
    return i
  }
  private report(r: Region, kind: ResinCup['kind'], to: number) {
    const areaMm2 = r.peak * this.pxArea
    const volumeMm3 = r.px * this.pxArea * this.h
    if (areaMm2 < MIN_AREA || volumeMm3 < MIN_VOLUME || (to - r.from + 1) * this.h < MIN_DEPTH || r.plate) return
    this.found.push({ kind, from: r.from, to, col: r.sc / r.px, row: r.sr / r.px, atCol: r.ac, atRow: r.ar, areaMm2, volumeMm3 })
  }
  layer(l: number, s: LayerSpans) {
    // 1. The gaps between lit spans, joined across rows into regions.
    const A: number[] = []
    const B: number[] = []
    const rowAt = new Int32Array(this.rows + 1)
    for (let r = 0; r < this.rows; r++) {
      rowAt[r] = A.length
      let x = 0
      for (let i = s.rowStart[r]!; i < s.rowStart[r + 1]!; i++) {
        if (s.a[i]! > x) {
          A.push(x)
          B.push(s.a[i]!)
        }
        x = Math.max(x, s.b[i]!)
      }
      if (x < this.width) {
        A.push(x)
        B.push(this.width)
      }
    }
    rowAt[this.rows] = A.length
    const up = new Int32Array(A.length)
    for (let i = 0; i < up.length; i++) up[i] = i
    const root = (i: number) => {
      while (up[i] !== i) {
        up[i] = up[up[i]!]!
        i = up[i]!
      }
      return i
    }
    for (let r = 1; r < this.rows; r++) {
      let i = rowAt[r - 1]!
      let j = rowAt[r]!
      while (i < rowAt[r]! && j < rowAt[r + 1]!) {
        if (A[i]! < B[j]! && A[j]! < B[i]!) up[root(i)] = root(j)
        if (B[i]! < B[j]!) i++
        else j++
      }
    }
    const ids = new Map<number, number>()
    const id: number[] = new Array(A.length)
    for (let r = 0; r < this.rows; r++)
      for (let i = rowAt[r]!; i < rowAt[r + 1]!; i++) {
        const k = root(i)
        let g = ids.get(k)
        if (g === undefined) {
          ids.set(k, (g = this.regions.length))
          this.regions.push({ parent: g, open: false, plate: l === 0, from: l, to: l, px: 0, peak: 0, sc: 0, sr: 0, ac: 0, ar: 0, aw: 0 })
        }
        const q = this.regions[g]!
        const n = B[i]! - A[i]!
        if (r === 0 || r === this.rows - 1 || A[i] === 0 || B[i] === this.width) q.open = true
        if (n > q.aw) {
          q.aw = n
          q.ac = (A[i]! + B[i]!) / 2
          q.ar = r + 0.5
        }
        q.px += n
        q.sc += (n * (A[i]! + B[i]!)) / 2
        q.sr += n * (r + 0.5)
        id[i] = g
      }
    for (const g of ids.values()) this.regions[g]!.peak = this.regions[g]!.px
    // 2. Join each region with the hollow it continues from the layer before.
    for (let r = 0; r < this.rows && l > 0; r++) {
      let i = rowAt[r]!
      let j = this.prevRow[r]!
      while (i < rowAt[r + 1]! && j < this.prevRow[r + 1]!) {
        if (A[i]! < this.prevB[j]! && this.prevA[j]! < B[i]!) {
          const x = this.find(id[i]!)
          const y = this.find(this.prevId[j]!)
          this.join(x, y, l)
        }
        if (B[i]! < this.prevB[j]!) i++
        else j++
      }
    }
    this.settle(ids.values(), l)
    this.prevA = A
    this.prevB = B
    this.prevId = id
    this.prevRow = rowAt
  }
  /** Region x of this layer carries on region y from before. */
  private join(x: number, y: number, l: number) {
    if (x === y) return
    const p = this.regions[x]!
    const q = this.regions[y]!
    // A sealed hollow meeting open air: it was a suction cup until now.
    if (q.open !== p.open) {
      const sealed = q.open ? p : q
      if (sealed.to < l) this.report(sealed, 'cup', l - 1)
    }
    p.parent = y
    q.open ||= p.open
    q.plate ||= p.plate
    if (p.from < q.from || (p.from === q.from && p.aw > q.aw)) {
      q.ac = p.ac
      q.ar = p.ar
      q.aw = p.aw
    }
    q.from = Math.min(q.from, p.from)
    q.to = l
    q.px += p.px
    q.peak = Math.max(q.peak, p.peak)
    q.sc += p.sc
    q.sr += p.sr
  }
  private settle(ids: Iterable<number>, l: number) {
    const touched = new Set<number>()
    for (const g of ids) touched.add(this.find(g))
    // 3. Hollows that end here without ever opening.
    for (const g of this.live) {
      const k = this.find(g)
      if (touched.has(k) || this.regions[k]!.open) continue
      this.report(this.regions[k]!, 'trapped', l - 1)
      this.regions[k]!.open = true
    }
    this.live = touched
  }
  private prevIds: number[] = []
  /** As `layer`, from gaps already joined into regions and matched with the layer before (geo.ts). */
  joined(l: number, g: LayerGaps) {
    const ids: number[] = []
    for (let i = 0; i < g.n; i++) {
      const [open, px, sc, sr, ac, ar, aw] = g.info.subarray(i * 7, i * 7 + 7) as unknown as number[]
      ids.push(this.regions.length)
      this.regions.push({ parent: this.regions.length, open: open === 1, plate: l === 0, from: l, to: l, px: px!, peak: px!, sc: sc!, sr: sr!, ac: ac!, ar: ar!, aw: aw! })
    }
    for (let i = 0; i < g.pairs.length; i += 2) this.join(this.find(ids[g.pairs[i]!]!), this.find(this.prevIds[g.pairs[i + 1]!]!), l)
    this.settle(ids, l)
    this.prevIds = ids
  }
  /** Everything found, biggest first. */
  finish(lastLayer: number): ResinCup[] {
    // Still sealed on the last layer (a cup printed open end last): it pulled all the way.
    for (const g of this.live) {
      const k = this.find(g)
      if (!this.regions[k]!.open) this.report(this.regions[k]!, 'cup', lastLayer)
    }
    return this.found.sort((a, b) => b.volumeMm3 - a.volumeMm3)
  }
}
