// The fast engine's copy of repair.ts, with the lookups done by Blood (../resin/geo.ts). Its results
// must stay identical; tests/fastEngine.test.mts compares them.
// Mesh repair for 3D printing. Pure functions so it runs in a worker and in tests.
//
// Steps, in order:
//   1. drop triangles with corrupt (NaN / infinite) coordinates
//   2. weld vertices closer than `weld` mm, which closes hairline cracks between faces
//   3. drop zero-area triangles and duplicates (a face and its exact reverse are an internal
//      double wall, so both go)
//   4. make the winding of each connected part consistent
//   5. fill holes: each boundary loop is triangulated in its best-fit plane, or fanned from
//      its centre when that fails
//   6. turn inside-out parts the right way out (a part inside another part is a cavity and
//      is left as it is)
import { ShapeUtils, Vector2 } from 'three'
import { mesh, type EdgeTable } from '../resin/geo.ts'
import type { RepairOptions, RepairResult, RepairSummary } from './repair.ts'

/** A corner this close (mm) to another face's open edge is stitched into it. */
const TJ_TOL = 0.01

/** True when face `f` contains the directed edge u -> v. */
function hasDirected(tri: number[], f: number, u: number, v: number) {
  for (let e = 0; e < 3; e++) if (tri[f * 3 + e] === u && tri[f * 3 + ((e + 1) % 3)] === v) return true
  return false
}

function flipFace(tri: number[], f: number) {
  const t = tri[f * 3 + 1]!
  tri[f * 3 + 1] = tri[f * 3 + 2]!
  tri[f * 3 + 2] = t
}

export function repairMesh(p: Float32Array, opts: RepairOptions = {}): RepairResult {
  const weld = opts.weld ?? 1e-3
  const inTris = Math.floor(p.length / 9)
  const summary: RepairSummary = {
    trianglesBefore: inTris,
    trianglesAfter: 0,
    removedInvalid: 0,
    removedDegenerate: 0,
    removedDuplicates: 0,
    flippedFaces: 0,
    holesFilled: 0,
    tJunctionsClosed: 0,
    internalWalls: 0,
    facesAdded: 0,
    invertedParts: 0,
    remainingOpenEdges: 0,
    remainingNonManifoldEdges: 0,
  }

  // 1-2. Weld onto a grid and drop corrupt triangles.
  const welded = mesh.weldNear(p, weld)
  const vx: number[] = Array.from(welded.v)
  let tri: number[] = Array.from(welded.tri)
  summary.removedInvalid = welded.bad

  // The edges of the faces as they stand, made again only when the faces have changed.
  let table: { of: number[]; length: number; flips: number; edges: EdgeTable } | null = null
  let flips = 0
  const edgesNow = () => {
    if (!table || table.of !== tri || table.length !== tri.length || table.flips !== flips) table = { of: tri, length: tri.length, flips, edges: mesh.edges(tri) }
    return table.edges
  }
  const flip = (f: number) => {
    flipFace(tri, f)
    flips++
  }
  /** The other face on side `s`, when exactly two share that edge, else -1. */
  const across = (E: EdgeTable, s: number) => {
    const e = E.slot[s]!
    if (E.count[e] !== 2) return -1
    const f = Math.floor(s / 3), a = Math.floor(E.list[E.first[e]!]! / 3)
    return a === f ? Math.floor(E.list[E.first[e]! + 1]! / 3) : a
  }

  // 3. Zero-area and duplicate faces.
  const area2 = (a: number, b: number, c: number) => {
    const ux = vx[b * 3]! - vx[a * 3]!, uy = vx[b * 3 + 1]! - vx[a * 3 + 1]!, uz = vx[b * 3 + 2]! - vx[a * 3 + 2]!
    const wx = vx[c * 3]! - vx[a * 3]!, wy = vx[c * 3 + 1]! - vx[a * 3 + 1]!, wz = vx[c * 3 + 2]! - vx[a * 3 + 2]!
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx
    return Math.sqrt(nx * nx + ny * ny + nz * nz)
  }
  {
    const { keep, flat, double } = mesh.distinct(tri, vx)
    summary.removedDegenerate += flat
    summary.removedDuplicates += double
    const next: number[] = []
    for (let f = 0; f < keep.length; f++) if (keep[f]) next.push(tri[f * 3]!, tri[f * 3 + 1]!, tri[f * 3 + 2]!)
    tri = next
  }

  // 3b. Internal walls: two parts meeting face to face, each keeping its own face there (often
  // triangulated differently, so step 3 misses them). Their outline edges join four faces.
  removeInternalWalls()

  function removeInternalWalls() {
    const E = edgesNow()
    const faces = tri.length / 3
    const normal = (f: number) => {
      const a = tri[f * 3]! * 3, b = tri[f * 3 + 1]! * 3, c = tri[f * 3 + 2]! * 3
      const ux = vx[b]! - vx[a]!, uy = vx[b + 1]! - vx[a + 1]!, uz = vx[b + 2]! - vx[a + 2]!
      const wx = vx[c]! - vx[a]!, wy = vx[c + 1]! - vx[a + 1]!, wz = vx[c + 2]! - vx[a + 2]!
      const n = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx]
      const l = Math.hypot(n[0]!, n[1]!, n[2]!) || 1
      return [n[0]! / l, n[1]! / l, n[2]! / l, vx[a]!, vx[a + 1]!, vx[a + 2]!] as const
    }
    const third = (f: number, u: number, v: number) => {
      for (let e = 0; e < 3; e++) {
        const w = tri[f * 3 + e]!
        if (w !== u && w !== v) return w
      }
      return -1
    }
    const wall = new Uint8Array(faces)
    let any = false
    for (let q = 0; q < E.size; q++) {
      if (E.count[q]! < 4 || E.count[q]! % 2) continue
      const list = Array.from(E.list.subarray(E.first[q]!, E.first[q + 1]!), (s) => Math.floor(s / 3))
      const u = E.ends[q * 2]!, v = E.ends[q * 2 + 1]!
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const f = list[i]!, g = list[j]!
          const nf = normal(f), ng = normal(g)
          if (nf[0] * ng[0] + nf[1] * ng[1] + nf[2] * ng[2] > -0.9999) continue
          // Same side of the shared edge, so the two faces overlap rather than fold back.
          const wf = third(f, u, v), wg = third(g, u, v)
          const off = (w: number) => (vx[w * 3]! - nf[3]) * nf[0] + (vx[w * 3 + 1]! - nf[4]) * nf[1] + (vx[w * 3 + 2]! - nf[5]) * nf[2]
          if (Math.abs(off(wg)) > 1e-4) continue
          const ex = vx[v * 3]! - vx[u * 3]!, ey = vx[v * 3 + 1]! - vx[u * 3 + 1]!, ez = vx[v * 3 + 2]! - vx[u * 3 + 2]!
          const side = (w: number) => {
            const px = vx[w * 3]! - vx[u * 3]!, py = vx[w * 3 + 1]! - vx[u * 3 + 1]!, pz = vx[w * 3 + 2]! - vx[u * 3 + 2]!
            return (ey * pz - ez * py) * nf[0] + (ez * px - ex * pz) * nf[1] + (ex * py - ey * px) * nf[2]
          }
          if (side(wf) * side(wg) <= 0) continue
          wall[f] = wall[g] = 1
          any = true
        }
      }
    }
    if (!any) return
    // Spread across each wall's inside (manifold edges, same plane and facing).
    const queue: number[] = []
    for (let f = 0; f < faces; f++) if (wall[f]) queue.push(f)
    while (queue.length) {
      const f = queue.pop()!
      const nf = normal(f)
      for (let e = 0; e < 3; e++) {
        const g = across(E, f * 3 + e)
        if (g < 0 || wall[g]) continue
        const ng = normal(g)
        if (nf[0] * ng[0] + nf[1] * ng[1] + nf[2] * ng[2] < 0.9999) continue
        wall[g] = 1
        queue.push(g)
      }
    }
    const next: number[] = []
    for (let f = 0; f < faces; f++) if (!wall[f]) next.push(tri[f * 3]!, tri[f * 3 + 1]!, tri[f * 3 + 2]!)
    // Keep it only when it opens nothing up.
    const openCount = (t: number[]) => {
      let n = 0
      for (const c of mesh.edges(t).count) if (c === 1) n++
      return n
    }
    if (openCount(next) > openCount(tri)) return
    summary.removedDuplicates += faces - next.length / 3
    summary.internalWalls++
    tri = next
  }

  // 4. Consistent winding: walk each part across manifold edges, flipping faces that disagree.
  {
    const E = edgesNow()
    const faces = tri.length / 3
    const visited = new Uint8Array(faces)
    const turned = new Uint8Array(faces)
    const queue: number[] = []
    for (let s = 0; s < faces; s++) {
      if (visited[s]) continue
      visited[s] = 1
      queue.push(s)
      while (queue.length) {
        const f = queue.pop()!
        for (let e = 0; e < 3; e++) {
          const u = tri[f * 3 + e]!
          const v = tri[f * 3 + ((e + 1) % 3)]!
          // A flipped face keeps its edges, but its first and last sides have changed places.
          const g = across(E, f * 3 + (turned[f] ? 2 - e : e))
          if (g < 0 || visited[g]) continue
          visited[g] = 1
          // A neighbour must run along the shared edge the other way (v -> u).
          if (hasDirected(tri, g, u, v)) {
            flip(g)
            turned[g] = 1
            summary.flippedFaces++
          }
          queue.push(g)
        }
      }
    }
  }

  // 5a. T-junction cracks: a boundary corner sitting on another face's boundary edge. Filling
  // such a crack gives zero-area triangles, so instead split that edge's face at the corner.
  for (let round = 0; round < 4; round++) {
    const merged = collapseShortOpenEdges()
    if (!splitTJunctions() && !merged) break
  }

  /** Merges the ends of open edges shorter than TJ_TOL (corners that just missed the weld). */
  function collapseShortOpenEdges(): number {
    const E = edgesNow()
    const to = new Map<number, number>()
    const root = (v: number) => {
      while (to.has(v)) v = to.get(v)!
      return v
    }
    for (let q = 0; q < E.size; q++) {
      if (E.count[q] !== 1) continue
      const u = root(E.ends[q * 2]!), v = root(E.ends[q * 2 + 1]!)
      if (u === v) continue
      const d = Math.hypot(vx[u * 3]! - vx[v * 3]!, vx[u * 3 + 1]! - vx[v * 3 + 1]!, vx[u * 3 + 2]! - vx[v * 3 + 2]!)
      if (d <= TJ_TOL) to.set(Math.max(u, v), Math.min(u, v))
    }
    if (!to.size) return 0
    const next: number[] = []
    for (let f = 0; f < tri.length / 3; f++) {
      const a = root(tri[f * 3]!), b = root(tri[f * 3 + 1]!), c = root(tri[f * 3 + 2]!)
      if (a === b || b === c || a === c || area2(a, b, c) < 1e-12) continue
      next.push(a, b, c)
    }
    tri = next
    summary.tJunctionsClosed += to.size
    return to.size
  }

  function splitTJunctions(): number {
    const E = edgesNow()
    const bEdges: [number, number, number][] = [] // face, u, v
    const bVerts = new Set<number>()
    for (let f = 0; f < tri.length / 3; f++) {
      for (let e = 0; e < 3; e++) {
        const u = tri[f * 3 + e]!
        const v = tri[f * 3 + ((e + 1) % 3)]!
        if (E.count[E.slot[f * 3 + e]!] !== 1) continue
        bEdges.push([f, u, v])
        bVerts.add(u)
        bVerts.add(v)
      }
    }
    if (!bEdges.length) return 0
    // Spatial hash of boundary corners.
    const cell = 1
    const grid = new Map<string, number[]>()
    const key = (x: number, y: number, z: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`
    for (const v of bVerts) {
      const k = key(vx[v * 3]!, vx[v * 3 + 1]!, vx[v * 3 + 2]!)
      const list = grid.get(k)
      if (list) list.push(v)
      else grid.set(k, [v])
    }
    const splits = new Map<number, { u: number; v: number; on: { t: number; m: number }[] }>()
    for (const [f, u, v] of bEdges) {
      if (splits.has(f)) continue
      const ax = vx[u * 3]!, ay = vx[u * 3 + 1]!, az = vx[u * 3 + 2]!
      const dx = vx[v * 3]! - ax, dy = vx[v * 3 + 1]! - ay, dz = vx[v * 3 + 2]! - az
      const len2 = dx * dx + dy * dy + dz * dz
      if (len2 < 1e-12) continue
      const len = Math.sqrt(len2)
      const tol = Math.min(TJ_TOL, len * 0.01)
      const on: { t: number; m: number }[] = []
      const lo = [Math.min(ax, ax + dx), Math.min(ay, ay + dy), Math.min(az, az + dz)].map((c) => Math.floor((c - tol) / cell))
      const hi = [Math.max(ax, ax + dx), Math.max(ay, ay + dy), Math.max(az, az + dz)].map((c) => Math.floor((c + tol) / cell))
      // Long edges span many cells; skip those (rare, and the fill below still tries them).
      if ((hi[0]! - lo[0]! + 1) * (hi[1]! - lo[1]! + 1) * (hi[2]! - lo[2]! + 1) > 4096) continue
      for (let i = lo[0]!; i <= hi[0]!; i++) {
        for (let j = lo[1]!; j <= hi[1]!; j++) {
          for (let k = lo[2]!; k <= hi[2]!; k++) {
            for (const m of grid.get(`${i},${j},${k}`) ?? []) {
              if (m === u || m === v) continue
              const px = vx[m * 3]! - ax, py = vx[m * 3 + 1]! - ay, pz = vx[m * 3 + 2]! - az
              const t = (px * dx + py * dy + pz * dz) / len2
              if (t * len <= tol || (1 - t) * len <= tol) continue
              const ex = px - t * dx, ey = py - t * dy, ez = pz - t * dz
              if (ex * ex + ey * ey + ez * ez <= tol * tol) on.push({ t, m })
            }
          }
        }
      }
      if (on.length) splits.set(f, { u, v, on: on.sort((a, b) => a.t - b.t) })
    }
    if (!splits.size) return 0
    const next: number[] = []
    for (let f = 0; f < tri.length / 3; f++) {
      const s = splits.get(f)
      if (!s) {
        next.push(tri[f * 3]!, tri[f * 3 + 1]!, tri[f * 3 + 2]!)
        continue
      }
      // Rotate so the face reads u, v, w; then fan from w along u -> m... -> v.
      let w = -1
      for (let e = 0; e < 3; e++) if (tri[f * 3 + e] === s.u) w = tri[f * 3 + ((e + 2) % 3)]!
      const chain = [s.u, ...s.on.map((o) => o.m), s.v]
      for (let i = 0; i + 1 < chain.length; i++) next.push(chain[i]!, chain[i + 1]!, w)
      summary.tJunctionsClosed += s.on.length
    }
    tri = next
    return splits.size
  }

  // 5b. Fill holes.
  {
    const E = edgesNow()
    const out = new Map<number, number[]>()
    let boundary = 0
    for (let f = 0; f < tri.length / 3; f++) {
      for (let e = 0; e < 3; e++) {
        const u = tri[f * 3 + e]!
        const v = tri[f * 3 + ((e + 1) % 3)]!
        if (E.count[E.slot[f * 3 + e]!] !== 1) continue
        const list = out.get(u)
        if (list) list.push(v)
        else out.set(u, [v])
        boundary++
      }
    }
    let used = 0
    for (const [start, nexts] of out) {
      while (nexts.length && used < boundary) {
        // Trace one loop of boundary edges.
        const loop = [start]
        let cur = nexts.pop()!
        used++
        let closed = false
        while (true) {
          if (cur === start) {
            closed = true
            break
          }
          loop.push(cur)
          const options = out.get(cur)
          if (!options?.length || loop.length > boundary) break
          cur = options.pop()!
          used++
        }
        if (closed && loop.length >= 3) fillLoop(loop)
      }
    }
  }

  function fillLoop(loop: number[]) {
    const n = loop.length
    const P = (i: number) => [vx[loop[i]! * 3]!, vx[loop[i]! * 3 + 1]!, vx[loop[i]! * 3 + 2]!] as const
    // Newell normal of the loop and its centre.
    let nx = 0, ny = 0, nz = 0, cx = 0, cy = 0, cz = 0
    for (let i = 0; i < n; i++) {
      const a = P(i), b = P((i + 1) % n)
      nx += (a[1] - b[1]) * (a[2] + b[2])
      ny += (a[2] - b[2]) * (a[0] + b[0])
      nz += (a[0] - b[0]) * (a[1] + b[1])
      cx += a[0]
      cy += a[1]
      cz += a[2]
    }
    cx /= n
    cy /= n
    cz /= n
    const added: number[] = []
    const len = Math.hypot(nx, ny, nz)
    if (n === 3) {
      added.push(loop[0]!, loop[2]!, loop[1]!)
    } else if (len > 1e-12) {
      // Project onto the loop's plane and ear-clip.
      nx /= len
      ny /= len
      nz /= len
      const ax = Math.abs(nx) < 0.9 ? [1, 0, 0] : [0, 1, 0]
      let ux = ny * ax[2]! - nz * ax[1]!, uy = nz * ax[0]! - nx * ax[2]!, uz = nx * ax[1]! - ny * ax[0]!
      const ul = Math.hypot(ux, uy, uz)
      ux /= ul
      uy /= ul
      uz /= ul
      const wx = ny * uz - nz * uy, wy = nz * ux - nx * uz, wz = nx * uy - ny * ux
      const pts = loop.map((_, i) => {
        const a = P(i)
        const dx = a[0] - cx, dy = a[1] - cy, dz = a[2] - cz
        return new Vector2(dx * ux + dy * uy + dz * uz, dx * wx + dy * wy + dz * wz)
      })
      // Fill faces run against the loop, so they need the opposite 2D winding.
      const loopSign = Math.sign(ShapeUtils.area(pts))
      let tris: number[][] = []
      try {
        tris = ShapeUtils.triangulateShape(pts, [])
      } catch {
        tris = []
      }
      if (tris.length === n - 2 && loopSign !== 0) {
        for (const [i, j, k] of tris) {
          const s = Math.sign(ShapeUtils.area([pts[i!]!, pts[j!]!, pts[k!]!]))
          if (s === loopSign) added.push(loop[i!]!, loop[k!]!, loop[j!]!)
          else added.push(loop[i!]!, loop[j!]!, loop[k!]!)
        }
      }
    }
    if (!added.length) {
      // Fan from the centre: always closes the hole, even when the loop is not flat.
      const c = vx.length / 3
      vx.push(cx, cy, cz)
      for (let i = 0; i < n; i++) added.push(loop[(i + 1) % n]!, loop[i]!, c)
    }
    let kept = 0
    for (let i = 0; i < added.length; i += 3) {
      if (area2(added[i]!, added[i + 1]!, added[i + 2]!) < 1e-12) continue
      tri.push(added[i]!, added[i + 1]!, added[i + 2]!)
      kept++
    }
    summary.facesAdded += kept
    if (kept) summary.holesFilled++
  }

  // 6. Inside-out parts, and what could not be fixed.
  {
    const E = edgesNow()
    const faces = tri.length / 3
    const parent = new Int32Array(faces)
    for (let i = 0; i < faces; i++) parent[i] = i
    const find = (a: number): number => {
      while (parent[a] !== a) {
        parent[a] = parent[parent[a]!]!
        a = parent[a]!
      }
      return a
    }
    const openParts = new Set<number>()
    for (let q = 0; q < E.size; q++) {
      const n = E.count[q]!, o = E.first[q]!
      if (n === 1) summary.remainingOpenEdges++
      else if (n > 2) summary.remainingNonManifoldEdges++
      for (let i = 1; i < n; i++) {
        const a = find(Math.floor(E.list[o]! / 3)), b = find(Math.floor(E.list[o + i]! / 3))
        if (a !== b) parent[a] = b
      }
    }
    for (let q = 0; q < E.size; q++) if (E.count[q] !== 2) openParts.add(find(Math.floor(E.list[E.first[q]!]! / 3)))

    interface Part {
      vol: number
      min: [number, number, number]
      max: [number, number, number]
    }
    const parts = new Map<number, Part>()
    for (let f = 0; f < faces; f++) {
      const r = find(f)
      let part = parts.get(r)
      if (!part) parts.set(r, (part = { vol: 0, min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }))
      const a = tri[f * 3]! * 3, b = tri[f * 3 + 1]! * 3, c = tri[f * 3 + 2]! * 3
      part.vol +=
        (vx[a]! * (vx[b + 1]! * vx[c + 2]! - vx[b + 2]! * vx[c + 1]!) -
          vx[a + 1]! * (vx[b]! * vx[c + 2]! - vx[b + 2]! * vx[c]!) +
          vx[a + 2]! * (vx[b]! * vx[c + 1]! - vx[b + 1]! * vx[c]!)) /
        6
      for (const i of [a, b, c]) {
        for (let k = 0; k < 3; k++) {
          if (vx[i + k]! < part.min[k]!) part.min[k] = vx[i + k]!
          if (vx[i + k]! > part.max[k]!) part.max[k] = vx[i + k]!
        }
      }
    }
    const inside = (a: Part, b: Part) => [0, 1, 2].every((k) => a.min[k]! >= b.min[k]! && a.max[k]! <= b.max[k]!)
    const flipRoots = new Set<number>()
    for (const [r, part] of parts) {
      if (part.vol >= 0 || openParts.has(r)) continue
      const cavity = [...parts.entries()].some(([r2, other]) => r2 !== r && other.vol > 0 && inside(part, other))
      if (!cavity) flipRoots.add(r)
    }
    if (flipRoots.size) {
      summary.invertedParts = flipRoots.size
      for (let f = 0; f < faces; f++) if (flipRoots.has(find(f))) flip(f)
    }
  }

  const positions = new Float32Array(tri.length * 3)
  for (let i = 0; i < tri.length; i++) {
    const v = tri[i]! * 3
    positions[i * 3] = vx[v]!
    positions[i * 3 + 1] = vx[v + 1]!
    positions[i * 3 + 2] = vx[v + 2]!
  }
  summary.trianglesAfter = tri.length / 3
  return { positions, summary }
}

