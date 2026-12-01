// Edits to layers that are already sliced: drawing or erasing spots, and taking out islands. Works on
// the layer records of the .goo file, one layer at a time.
import { checksum, decodeLayer, LayerEncoder } from './goo.ts'
import { findIslands, MIN_ISLAND_MM2, SpanSet, type ResinIsland } from './slice.ts'

/** A round dab on a layer, in pixels. */
export interface Dab {
  col: number
  row: number
  r: number
}

/** The encoded image inside a layer record. */
export function layerImage(rec: Uint8Array) {
  const len = new DataView(rec.buffer, rec.byteOffset, rec.byteLength).getUint32(66)
  return rec.subarray(71, 71 + len - 2)
}

/** The same record (exposure, lift and so on) with another image. */
function withImage(rec: Uint8Array, image: Uint8Array) {
  const out = new Uint8Array(74 + image.length)
  out.set(rec.subarray(0, 66))
  new DataView(out.buffer).setUint32(66, image.length + 2)
  out[70] = 0x55
  out.set(image, 71)
  out[71 + image.length] = checksum(image)
  out[72 + image.length] = 0x0d
  out[73 + image.length] = 0x0a
  return out
}

/** Changes rows r0..r1 of a layer in place; everything else is copied as it is. */
function rewriteRows(rec: Uint8Array, resX: number, r0: number, r1: number, change: (row: number, px: Uint8Array) => void) {
  const enc = new LayerEncoder()
  const px = new Uint8Array(resX)
  let pos = 0
  const start = r0 * resX
  const end = (r1 + 1) * resX
  decodeLayer(layerImage(rec), (length, value) => {
    while (length > 0) {
      let n: number
      if (pos < start) {
        n = Math.min(length, start - pos)
        enc.run(n, value)
      } else if (pos >= end) {
        n = length
        enc.run(n, value)
      } else {
        const col = pos % resX
        n = Math.min(length, resX - col)
        px.fill(value, col, col + n)
        if (col + n === resX) {
          change(Math.floor(pos / resX), px)
          for (let c = 0; c < resX; ) {
            let e = c + 1
            while (e < resX && px[e] === px[c]) e++
            enc.run(e - c, px[c]!)
            c = e
          }
        }
      }
      pos += n
      length -= n
    }
  })
  return withImage(rec, enc.finish())
}

/** Draws (or erases) dabs on a layer. */
export function dabLayer(rec: Uint8Array, resX: number, resY: number, dabs: Dab[], on: boolean) {
  if (!dabs.length) return rec
  let r0 = Infinity
  let r1 = -Infinity
  for (const d of dabs) {
    r0 = Math.min(r0, Math.floor(d.row - d.r))
    r1 = Math.max(r1, Math.ceil(d.row + d.r))
  }
  r0 = Math.max(0, r0)
  r1 = Math.min(resY - 1, r1)
  if (r1 < r0) return rec
  return rewriteRows(rec, resX, r0, r1, (row, px) => {
    for (const d of dabs) {
      const dy = row + 0.5 - d.row
      if (Math.abs(dy) > d.r) continue
      const hw = Math.sqrt(d.r * d.r - dy * dy)
      px.fill(on ? 255 : 0, Math.max(0, Math.round(d.col - hw)), Math.max(0, Math.min(resX, Math.round(d.col + hw))))
    }
  })
}

/** The lit (at least half) pixels of a layer as spans. */
export function layerSpans(rec: Uint8Array, resX: number, resY: number) {
  const s = new SpanSet(resY)
  let pos = 0
  decodeLayer(layerImage(rec), (length, value) => {
    if (value >= 128) {
      let p = pos
      let left = length
      while (left > 0) {
        const row = Math.floor(p / resX)
        const col = p % resX
        const n = Math.min(left, resX - col)
        s.startRow(row)
        s.add(col, col + n)
        p += n
        left -= n
      }
    }
    pos += length
  })
  s.endLayer()
  return s
}

/** Lit area in pixels, grey counted by its level. */
export function litPixels(rec: Uint8Array) {
  let lit = 0
  decodeLayer(layerImage(rec), (n, v) => {
    if (v) lit += (n * v) / 255
  })
  return lit
}

export interface LayerGeometry {
  resX: number
  resY: number
  pxArea: number
  layerHeight: number
  toX: (col: number) => number
  toY: (row: number) => number
  minZ: number
}

/** Islands that start on layer `l`. */
export function islandsOn(cur: Uint8Array, prev: Uint8Array, l: number, g: LayerGeometry): ResinIsland[] {
  const min = Math.max(3, Math.ceil(MIN_ISLAND_MM2 / g.pxArea))
  return findIslands(layerSpans(cur, g.resX, g.resY), layerSpans(prev, g.resX, g.resY))
    .filter((i) => i.pixels >= min)
    .map((i) => ({ layer: l, x: g.toX(i.col), y: g.toY(i.row), z: g.minZ + (l + 0.5) * g.layerHeight, areaMm2: i.pixels * g.pxArea, col: i.col, row: i.row, radiusPx: Math.max(i.halfW, i.halfH) }))
}

/** For every span, the number of the connected patch it belongs to. */
function patches(s: SpanSet, rows: number) {
  const up = new Int32Array(s.n)
  for (let i = 0; i < s.n; i++) up[i] = i
  const find = (i: number) => {
    while (up[i] !== i) {
      up[i] = up[up[i]!]!
      i = up[i]!
    }
    return i
  }
  for (let r = 1; r < rows; r++) {
    let i = s.rowStart[r - 1]!
    let j = s.rowStart[r]!
    while (i < s.rowStart[r]! && j < s.rowStart[r + 1]!) {
      if (s.a[i]! <= s.b[j]! && s.a[j]! <= s.b[i]!) up[find(i)] = find(j)
      if (s.b[i]! < s.b[j]!) i++
      else j++
    }
  }
  for (let i = 0; i < s.n; i++) up[i] = find(i)
  return up
}

/** Layers an island's removal may climb through. */
const MAX_CLIMB = 4000

/**
 * Takes out the patch at (col, row) of layer `l`, and everything above it that stands on nothing
 * else. Returns the changed records by layer, or null when there is nothing lit there.
 */
export function removeIsland(record: (l: number) => Uint8Array | undefined, layers: number, l: number, col: number, row: number, resX: number, resY: number): Map<number, Uint8Array> | null {
  const changed = new Map<number, Uint8Array>()
  let gone: SpanSet | null = null
  for (let n = l; n < Math.min(layers, l + MAX_CLIMB); n++) {
    const rec = record(n)
    if (!rec) break
    const s = layerSpans(rec, resX, resY)
    const group = patches(s, resY)
    const out = new Set<number>()
    if (!gone) {
      // The patch under (or nearest to) the spot: a ring's centre can be empty.
      let best = Infinity
      let hit = -1
      for (let r = 0; r < resY; r++)
        for (let i = s.rowStart[r]!; i < s.rowStart[r + 1]!; i++) {
          const dx = col < s.a[i]! ? s.a[i]! - col : col > s.b[i]! ? col - s.b[i]! : 0
          const d = Math.hypot(dx, r + 0.5 - row)
          if (d < best) {
            best = d
            hit = group[i]!
          }
        }
      if (hit < 0 || best > 12) return null
      out.add(hit)
    } else {
      // Patches over what was taken out, unless they also stand on something that stayed.
      const prev = layerSpans(changed.get(n - 1)!, resX, resY)
      for (const [under, mark] of [[gone, true], [prev, false]] as const)
        for (let r = 0; r < resY; r++) {
          let i = s.rowStart[r]!
          let j = under.rowStart[r]!
          while (i < s.rowStart[r + 1]! && j < under.rowStart[r + 1]!) {
            if (s.a[i]! < under.b[j]! && under.a[j]! < s.b[i]!) {
              if (mark) out.add(group[i]!)
              else out.delete(group[i]!)
            }
            if (s.b[i]! < under.b[j]!) i++
            else j++
          }
        }
    }
    if (!out.size) break
    const now = new SpanSet(resY)
    let r0 = resY
    let r1 = 0
    for (let r = 0; r < resY; r++)
      for (let i = s.rowStart[r]!; i < s.rowStart[r + 1]!; i++)
        if (out.has(group[i]!)) {
          now.startRow(r)
          now.add(s.a[i]!, s.b[i]!)
          r0 = Math.min(r0, r)
          r1 = Math.max(r1, r)
        }
    now.endLayer()
    changed.set(
      n,
      rewriteRows(rec, resX, Math.max(0, r0 - 2), Math.min(resY - 1, r1 + 2), (y, px) => {
        for (let q = Math.max(0, y - 2); q <= Math.min(resY - 1, y + 2); q++)
          for (let i = now.rowStart[q]!; i < now.rowStart[q + 1]!; i++) {
            if (q === y) px.fill(0, now.a[i]!, now.b[i]!)
            // Its soft grey edge goes too, but not its neighbours.
            for (let c = Math.max(0, now.a[i]! - 2); c < Math.min(resX, now.b[i]! + 2); c++) if (px[c]! < 128) px[c] = 0
          }
      }),
    )
    gone = now
  }
  return changed.size ? changed : null
}
