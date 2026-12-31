/**
 * A light copy of a big mesh, to draw while the view moves. Corners that fall in the same small cell
 * become one, so tiny triangles vanish and the shape stays closed. Works in slices: each `next()`
 * does a few milliseconds of work.
 */
export interface LightMesh {
  position: Float32Array
  normal: Float32Array
  index: Uint32Array
}

/** About how many triangles a light copy has at most. */
const TARGET = 400_000
/** Triangles handled per slice. */
const SLICE = 40_000

export function* lightMesh(pos: ArrayLike<number>, index: ArrayLike<number> | null, target = TARGET): Generator<undefined, LightMesh, void> {
  const corners = index ? index.length : pos.length / 3
  const tris = Math.floor(corners / 3)
  const at = (c: number) => (index ? index[c]! : c) * 3

  // Size and surface decide how coarse the cells have to be.
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  let area = 0
  for (let t = 0; t < tris; t++) {
    const a = at(t * 3)
    const b = at(t * 3 + 1)
    const c = at(t * 3 + 2)
    for (const v of [a, b, c]) {
      for (let k = 0; k < 3; k++) {
        const x = pos[v + k]!
        if (x < lo[k]!) lo[k] = x
        if (x > hi[k]!) hi[k] = x
      }
    }
    const ux = pos[b]! - pos[a]!, uy = pos[b + 1]! - pos[a + 1]!, uz = pos[b + 2]! - pos[a + 2]!
    const vx = pos[c]! - pos[a]!, vy = pos[c + 1]! - pos[a + 1]!, vz = pos[c + 2]! - pos[a + 2]!
    area += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2
    if (t % SLICE === SLICE - 1) yield
  }
  const extent = Math.max(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!, 1e-6)
  const cell = Math.max(extent / 1000, Math.sqrt((2.3 * area) / target))

  // Cells in use: an open hash from cell to its number.
  let size = 1 << 19
  let keys = new Int32Array(size).fill(-1)
  let ids = new Int32Array(size)
  let cells = 0
  let sum = new Float32Array(3 << 18)
  let hits = new Uint32Array(1 << 18)
  // One corner per cell and facing (6 ways), so real edges stay crisp.
  let faced = new Int32Array(6 << 18).fill(-1)
  let verts = 0
  let vCell = new Uint32Array(1 << 18)
  let vNormal = new Float32Array(3 << 18)
  let out = new Uint32Array(3 << 18)
  let used = 0

  const slot = (key: number) => {
    let h = Math.imul(key, 0x9e3779b1) >>> 0
    h = (h ^ (h >>> 15)) & (size - 1)
    while (keys[h] !== -1 && keys[h] !== key) h = (h + 1) & (size - 1)
    return h
  }
  const cellOf = (v: number) => {
    const x = Math.floor((pos[v]! - lo[0]!) / cell)
    const y = Math.floor((pos[v + 1]! - lo[1]!) / cell)
    const z = Math.floor((pos[v + 2]! - lo[2]!) / cell)
    const key = x + y * 1024 + z * 1048576
    let h = slot(key)
    if (keys[h] === -1) {
      if (cells * 2 > size) {
        const was = keys
        const wasIds = ids
        size *= 2
        keys = new Int32Array(size).fill(-1)
        ids = new Int32Array(size)
        for (let i = 0; i < was.length; i++) {
          if (was[i] === -1) continue
          const n = slot(was[i]!)
          keys[n] = was[i]!
          ids[n] = wasIds[i]!
        }
        h = slot(key)
      }
      if (cells === hits.length) {
        hits = grow(hits)
        sum = grow(sum)
        const more = new Int32Array(faced.length * 2).fill(-1)
        more.set(faced)
        faced = more
      }
      keys[h] = key
      ids[h] = cells++
    }
    return ids[h]!
  }

  for (let t = 0; t < tris; t++) {
    if (t % SLICE === SLICE - 1) yield
    const a = at(t * 3)
    const b = at(t * 3 + 1)
    const c = at(t * 3 + 2)
    const ca = cellOf(a)
    const cb = cellOf(b)
    const cc = cellOf(c)
    for (const [v, id] of [[a, ca], [b, cb], [c, cc]] as const) {
      sum[id * 3] = sum[id * 3]! + pos[v]! - lo[0]!
      sum[id * 3 + 1] = sum[id * 3 + 1]! + pos[v + 1]! - lo[1]!
      sum[id * 3 + 2] = sum[id * 3 + 2]! + pos[v + 2]! - lo[2]!
      hits[id] = hits[id]! + 1
    }
    const ux = pos[b]! - pos[a]!, uy = pos[b + 1]! - pos[a + 1]!, uz = pos[b + 2]! - pos[a + 2]!
    const vx = pos[c]! - pos[a]!, vy = pos[c + 1]! - pos[a + 1]!, vz = pos[c + 2]! - pos[a + 2]!
    const nx = uy * vz - uz * vy
    const ny = uz * vx - ux * vz
    const nz = ux * vy - uy * vx
    const mx = Math.abs(nx), my = Math.abs(ny), mz = Math.abs(nz)
    const side = mx >= my && mx >= mz ? (nx < 0 ? 1 : 0) : my >= mz ? (ny < 0 ? 3 : 2) : nz < 0 ? 5 : 4
    const flat = ca === cb || cb === cc || ca === cc
    if (!flat && used + 3 > out.length) out = grow(out)
    for (const id of [ca, cb, cc]) {
      let v = faced[id * 6 + side]!
      if (v < 0) {
        // Triangles that vanish still shade the corners around them, but make no corners of their own.
        if (flat) continue
        if (verts === vCell.length) {
          vCell = grow(vCell)
          vNormal = grow(vNormal)
        }
        v = verts++
        faced[id * 6 + side] = v
        vCell[v] = id
      }
      vNormal[v * 3] = vNormal[v * 3]! + nx
      vNormal[v * 3 + 1] = vNormal[v * 3 + 1]! + ny
      vNormal[v * 3 + 2] = vNormal[v * 3 + 2]! + nz
      if (!flat) out[used++] = v
    }
  }

  const position = new Float32Array(verts * 3)
  const normal = vNormal.slice(0, verts * 3)
  for (let v = 0; v < verts; v++) {
    const id = vCell[v]!
    for (let k = 0; k < 3; k++) position[v * 3 + k] = lo[k]! + sum[id * 3 + k]! / hits[id]!
    const l = Math.hypot(normal[v * 3]!, normal[v * 3 + 1]!, normal[v * 3 + 2]!) || 1
    for (let k = 0; k < 3; k++) normal[v * 3 + k] = normal[v * 3 + k]! / l
  }
  return { position, normal, index: out.slice(0, used) }
}

function grow<T extends Uint32Array | Float32Array>(a: T): T {
  const b = new (a.constructor as new (n: number) => T)(a.length * 2)
  b.set(a)
  return b
}
