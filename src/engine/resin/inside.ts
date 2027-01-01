// The empty inside of a hollowed model as a surface, to show in the 3D view: the layers' cells are
// gathered into a coarser grid and wrapped with surface nets, so it comes out smooth and closed.

/** Where the cells of a hollowing plan are, in the model's coordinates (mm). */
export interface InsideGrid {
  nx: number
  ny: number
  layers: number
  words: number
  /** Per layer, one bit per cell: 1 = left empty. */
  inner: Uint32Array
  /** Per layer, one bit per cell: 1 = part of the model before hollowing. */
  whole: Uint32Array
  /** Centre of cell (0, 0) on layer 0, and the step to the next one along each axis (may be negative). */
  origin: [number, number, number]
  step: [number, number, number]
}

export interface InsideMesh {
  position: Float32Array
  /** Triangles face into the empty space, as the walls of a hollow do. */
  index: Uint32Array
}

/** Volume of the empty cells (mm³). */
export function insideVolume(g: InsideGrid): number {
  let bits = 0
  for (let v of g.inner) {
    v -= (v >>> 1) & 0x55555555
    v = (v & 0x33333333) + ((v >>> 2) & 0x33333333)
    bits += Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24
  }
  return bits * Math.abs(g.step[0] * g.step[1] * g.step[2])
}

/** The coarser grid the surface is wrapped round: cells gathered into one each way, and its size. */
export function insideGrid(g: InsideGrid, across = 200): { f: [number, number, number]; s: [number, number, number] } {
  const size = [g.nx, g.ny, g.layers]
  const step = g.step.map(Math.abs)
  const voxel = Math.max(...step, Math.max(...size.map((n, k) => n * step[k]!)) / across)
  const f = step.map((s) => Math.max(1, Math.round(voxel / s))) as [number, number, number]
  // One empty cell all round, so the surface closes.
  return { f, s: size.map((n, k) => Math.ceil(n / f[k]!) + 2) as [number, number, number] }
}

export function insideMesh(g: InsideGrid, across = 200): InsideMesh {
  const { f, s: [sx, sy, sz] } = insideGrid(g, across)
  const field = new Float32Array(sx * sy * sz)
  const part = 1 / (f[0]! * f[1]! * f[2]!)
  for (let l = 0; l < g.layers; l++) {
    const oz = (Math.floor(l / f[2]!) + 1) * sx * sy
    for (let w = 0; w < g.words; w++) {
      let v = g.inner[l * g.words + w]!
      while (v) {
        const b = 31 - Math.clz32(v & -v)
        v &= v - 1
        const i = w * 32 + b
        const x = i % g.nx
        const y = (i - x) / g.nx
        const at = oz + (Math.floor(y / f[1]!) + 1) * sx + Math.floor(x / f[0]!) + 1
        field[at] = field[at]! + part
      }
    }
  }

  const pos: number[] = []
  const idx: number[] = []
  const vert = new Int32Array(sx * sy * sz).fill(-1)
  const at = (x: number, y: number, z: number) => x + y * sx + z * sx * sy
  const world = (v: number, k: number) => g.origin[k]! + ((v - 1) * f[k]! + (f[k]! - 1) / 2) * g.step[k]!
  const ISO = 0.5
  for (let z = 0; z < sz - 1; z++) {
    for (let y = 0; y < sy - 1; y++) {
      for (let x = 0; x < sx - 1; x++) {
        let mask = 0
        for (let c = 0; c < 8; c++) if (field[at(x + (c & 1), y + ((c >> 1) & 1), z + (c >> 2))]! >= ISO) mask |= 1 << c
        if (mask === 0 || mask === 255) continue
        // The corner of the surface in this cube: the middle of where its edges cross.
        let px = 0, py = 0, pz = 0, n = 0
        for (let c = 0; c < 8; c++) {
          for (let k = 0; k < 3; k++) {
            if (c & (1 << k)) continue
            const d = c | (1 << k)
            if (((mask >> c) & 1) === ((mask >> d) & 1)) continue
            const a = field[at(x + (c & 1), y + ((c >> 1) & 1), z + (c >> 2))]!
            const b = field[at(x + (d & 1), y + ((d >> 1) & 1), z + (d >> 2))]!
            const t = (ISO - a) / (b - a)
            px += (c & 1) + (k === 0 ? t : 0)
            py += ((c >> 1) & 1) + (k === 1 ? t : 0)
            pz += (c >> 2) + (k === 2 ? t : 0)
            n++
          }
        }
        vert[at(x, y, z)] = pos.length / 3
        pos.push(world(x + px / n, 0), world(y + py / n, 1), world(z + pz / n, 2))
      }
    }
  }
  // Two triangles across every grid edge that goes in or out of the empty space.
  const flip = g.step[0] * g.step[1] * g.step[2] < 0
  const off = [1, sx, sx * sy]
  for (let z = 1; z < sz - 1; z++) {
    for (let y = 1; y < sy - 1; y++) {
      for (let x = 1; x < sx - 1; x++) {
        const o = at(x, y, z)
        const here = field[o]! >= ISO
        for (let k = 0; k < 3; k++) {
          if (field[o + off[k]!]! >= ISO === here) continue
          const u = off[(k + 1) % 3]!
          const v = off[(k + 2) % 3]!
          const [a, b, c, d] = [vert[o - u - v]!, vert[o - v]!, vert[o]!, vert[o - u]!]
          if (here !== flip) idx.push(a, c, b, a, d, c)
          else idx.push(a, b, c, a, c, d)
        }
      }
    }
  }
  // The low faces of the grid are empty, but edges leaving them still count.
  return { position: new Float32Array(pos), index: new Uint32Array(idx) }
}

/** Pockets smaller than this (mm³) neither pull on the film nor hold much resin. */
export const MIN_POCKET = 15

/** The coarser steps pockets are followed in. `at` is where a step is in the model. */
export function pocketGrid(g: InsideGrid, across = 200) {
  const step = g.step.map(Math.abs)
  const cell = Math.max(step[0]!, step[1]!, Math.max(g.nx * step[0]!, g.ny * step[1]!) / across)
  const fx = Math.max(1, Math.round(cell / step[0]!))
  const fy = Math.max(1, Math.round(cell / step[1]!))
  const at = (x: number, y: number, l: number): [number, number, number] => [g.origin[0] + (x * fx + (fx - 1) / 2) * g.step[0], g.origin[1] + (y * fy + (fy - 1) / 2) * g.step[1], g.origin[2] + l * g.step[2]]
  return { fx, fy, sx: Math.ceil(g.nx / fx), sy: Math.ceil(g.ny / fy), mm3: fx * fy * step[0]! * step[1]! * step[2]!, at }
}

/**
 * The lowest spot of every pocket: each place where the hollow starts on its own while printing is a
 * suction cup until air gets in there, even when it joins the rest further up. Points just inside.
 */
export function lowSpots(g: InsideGrid, across = 200): [number, number, number][] {
  const { fx, fy, sx, sy, mm3, at } = pocketGrid(g, across)
  const n = sx * sy
  interface Pocket { up: number; volume: number; at: [number, number, number] }
  const pockets: Pocket[] = []
  const found: Pocket[] = []
  const root = (i: number) => {
    while (pockets[i]!.up !== i) i = pockets[i]!.up
    return i
  }
  let prev = new Int32Array(n).fill(-1)
  let cur = new Int32Array(n).fill(-1)
  const empty = new Uint8Array(n)
  const stack: number[] = []
  for (let l = 0; l < g.layers; l++) {
    empty.fill(0)
    for (let w = 0; w < g.words; w++) {
      let v = g.inner[l * g.words + w]!
      while (v) {
        const i = w * 32 + 31 - Math.clz32(v & -v)
        v &= v - 1
        const x = i % g.nx
        empty[Math.floor((i - x) / g.nx / fy) * sx + Math.floor(x / fx)] = 1
      }
    }
    cur.fill(-1)
    for (let s = 0; s < n; s++) {
      if (!empty[s] || cur[s] !== -1) continue
      // One open area of this layer, and the pockets under it.
      const area: number[] = []
      const under = new Set<number>()
      stack.push(s)
      cur[s] = -2
      while (stack.length) {
        const i = stack.pop()!
        area.push(i)
        if (prev[i]! >= 0) under.add(root(prev[i]!))
        const x = i % sx
        for (const j of [x > 0 ? i - 1 : -1, x < sx - 1 ? i + 1 : -1, i - sx, i + sx]) {
          if (j < 0 || j >= n || !empty[j] || cur[j] !== -1) continue
          cur[j] = -2
          stack.push(j)
        }
      }
      let id: number
      if (!under.size) {
        const mx = area.reduce((a, i) => a + (i % sx), 0) / area.length
        const my = area.reduce((a, i) => a + Math.floor(i / sx), 0) / area.length
        const far = (i: number) => (i % sx - mx) * (i % sx - mx) + (Math.floor(i / sx) - my) * (Math.floor(i / sx) - my)
        const mid = area.reduce((b, i) => (far(i) < far(b) ? i : b))
        id = pockets.length
        pockets.push({ up: id, volume: 0, at: at(mid % sx, Math.floor(mid / sx), l) })
      } else {
        // Pockets meet here: the biggest goes on, the others were cups of their own until now.
        const ids = [...under].sort((a, b) => pockets[b]!.volume - pockets[a]!.volume)
        id = ids[0]!
        for (const o of ids.slice(1)) {
          if (pockets[o]!.volume >= MIN_POCKET) found.push(pockets[o]!)
          pockets[o]!.up = id
        }
      }
      pockets[id]!.volume += area.length * mm3
      for (const i of area) cur[i] = id
    }
    ;[prev, cur] = [cur, prev]
  }
  for (const [i, p] of pockets.entries()) if (p.up === i && p.volume >= MIN_POCKET) found.push(p)
  return found.sort((a, b) => b.volume - a.volume).map((p) => p.at)
}
