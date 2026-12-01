// Sculpting: a brush that raises, inflates, smooths, flattens or pinches a mesh, and adds triangles
// under the brush where the mesh is too coarse for it. Keeps the mesh closed.

export type SculptMode = 'draw' | 'inflate' | 'smooth' | 'flatten' | 'pinch'
type P3 = [number, number, number]

const MAX_TRIS = 2_000_000

export class SculptMesh {
  pos: Float64Array
  tri: Int32Array
  nv = 0
  nt = 0
  /** Triangles around each vertex: list[head[v] .. head[v + 1]]. */
  private head = new Int32Array(0)
  private list = new Int32Array(0)

  /** From plain triangles (9 numbers each); corners in the same place become one vertex. */
  constructor(p: Float32Array) {
    this.nt = Math.floor(p.length / 9)
    this.tri = new Int32Array(this.nt * 3)
    const ids = new Map<string, number>()
    const pos: number[] = []
    for (let i = 0; i < this.nt * 3; i++) {
      const k = `${Math.round(p[i * 3]! * 1e4)},${Math.round(p[i * 3 + 1]! * 1e4)},${Math.round(p[i * 3 + 2]! * 1e4)}`
      let id = ids.get(k)
      if (id === undefined) {
        ids.set(k, (id = ids.size))
        pos.push(p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!)
      }
      this.tri[i] = id
    }
    this.nv = ids.size
    this.pos = Float64Array.from(pos)
    this.index()
  }

  private index() {
    const head = new Int32Array(this.nv + 1)
    for (let i = 0; i < this.nt * 3; i++) head[this.tri[i]! + 1]!++
    for (let v = 0; v < this.nv; v++) head[v + 1]! += head[v]!
    const at = head.slice()
    const list = new Int32Array(this.nt * 3)
    for (let i = 0; i < this.nt * 3; i++) list[at[this.tri[i]!]!++] = Math.floor(i / 3)
    this.head = head
    this.list = list
  }

  /** Plain triangles, moved by `-offset`. */
  triangles(offset: P3 = [0, 0, 0]): Float32Array {
    const out = new Float32Array(this.nt * 9)
    for (let t = 0; t < this.nt; t++) this.write(t, out, offset)
    return out
  }
  /** Writes triangle `t` into an array of plain triangles. */
  write(t: number, out: Float32Array, o: P3) {
    for (let k = 0; k < 3; k++) {
      const v = this.tri[t * 3 + k]! * 3
      out[t * 9 + k * 3] = this.pos[v]! - o[0]
      out[t * 9 + k * 3 + 1] = this.pos[v + 1]! - o[1]
      out[t * 9 + k * 3 + 2] = this.pos[v + 2]! - o[2]
    }
  }

  private faceNormal(t: number): P3 {
    const a = this.tri[t * 3]! * 3, b = this.tri[t * 3 + 1]! * 3, c = this.tri[t * 3 + 2]! * 3
    const p = this.pos
    const ux = p[b]! - p[a]!, uy = p[b + 1]! - p[a + 1]!, uz = p[b + 2]! - p[a + 2]!
    const vx = p[c]! - p[a]!, vy = p[c + 1]! - p[a + 1]!, vz = p[c + 2]! - p[a + 2]!
    return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
  }
  private normal(v: number): P3 {
    let x = 0, y = 0, z = 0
    for (let i = this.head[v]!; i < this.head[v + 1]!; i++) {
      const n = this.faceNormal(this.list[i]!)
      x += n[0]
      y += n[1]
      z += n[2]
    }
    const l = Math.hypot(x, y, z) || 1
    return [x / l, y / l, z / l]
  }

  /**
   * One dab of the brush. `facing` is the surface direction under the pointer, so the far side of a
   * thin wall isn't touched. Returns the triangles that changed.
   */
  dab(mode: SculptMode, c: P3, facing: P3, r: number, strength: number): Set<number> {
    const near: { v: number; f: number; n: P3 }[] = []
    for (let v = 0; v < this.nv; v++) {
      const dx = this.pos[v * 3]! - c[0], dy = this.pos[v * 3 + 1]! - c[1], dz = this.pos[v * 3 + 2]! - c[2]
      const q = (dx * dx + dy * dy + dz * dz) / (r * r)
      if (q >= 1) continue
      const n = this.normal(v)
      if (n[0] * facing[0] + n[1] * facing[1] + n[2] * facing[2] < -0.2) continue
      near.push({ v, f: (1 - q) * (1 - q), n })
    }
    const changed = new Set<number>()
    if (!near.length) return changed
    // Average direction and middle of what's under the brush.
    let nx = 0, ny = 0, nz = 0, mx = 0, my = 0, mz = 0, w = 0
    for (const { v, f, n } of near) {
      nx += n[0] * f
      ny += n[1] * f
      nz += n[2] * f
      mx += this.pos[v * 3]! * f
      my += this.pos[v * 3 + 1]! * f
      mz += this.pos[v * 3 + 2]! * f
      w += f
    }
    const l = Math.hypot(nx, ny, nz) || 1
    const N: P3 = [nx / l, ny / l, nz / l]
    const M: P3 = [mx / w, my / w, mz / w]
    const step = strength * r * 0.08
    const moved: number[] = []
    for (const { v, f, n } of near) {
      const p: P3 = [this.pos[v * 3]!, this.pos[v * 3 + 1]!, this.pos[v * 3 + 2]!]
      let d: P3 = [0, 0, 0]
      if (mode === 'draw') d = [N[0] * step * f, N[1] * step * f, N[2] * step * f]
      else if (mode === 'inflate') d = [n[0] * step * f, n[1] * step * f, n[2] * step * f]
      else if (mode === 'flatten') {
        const h = ((p[0] - M[0]) * N[0] + (p[1] - M[1]) * N[1] + (p[2] - M[2]) * N[2]) * f * Math.min(1, Math.abs(strength))
        d = [-N[0] * h, -N[1] * h, -N[2] * h]
      } else if (mode === 'pinch') {
        const k = f * strength * 0.25
        // Along the surface only.
        const q: P3 = [c[0] - p[0], c[1] - p[1], c[2] - p[2]]
        const h = q[0] * N[0] + q[1] * N[1] + q[2] * N[2]
        d = [(q[0] - N[0] * h) * k, (q[1] - N[1] * h) * k, (q[2] - N[2] * h) * k]
      } else {
        const around = new Set<number>()
        for (let i = this.head[v]!; i < this.head[v + 1]!; i++) for (let k = 0; k < 3; k++) around.add(this.tri[this.list[i]! * 3 + k]!)
        around.delete(v)
        let ax = 0, ay = 0, az = 0
        for (const u of around) {
          ax += this.pos[u * 3]!
          ay += this.pos[u * 3 + 1]!
          az += this.pos[u * 3 + 2]!
        }
        const k = f * Math.min(1, Math.abs(strength)) * 0.7
        if (around.size) d = [(ax / around.size - p[0]) * k, (ay / around.size - p[1]) * k, (az / around.size - p[2]) * k]
      }
      moved.push(v, p[0] + d[0], p[1] + d[1], p[2] + d[2])
      for (let i = this.head[v]!; i < this.head[v + 1]!; i++) changed.add(this.list[i]!)
    }
    for (let i = 0; i < moved.length; i += 4) {
      const v = moved[i]! * 3
      this.pos[v] = moved[i + 1]!
      this.pos[v + 1] = moved[i + 2]!
      this.pos[v + 2] = moved[i + 3]!
    }
    return changed
  }

  /** Splits edges longer than `len` near the brush. Returns whether anything was split. */
  refine(c: P3, r: number, len: number): boolean {
    let any = false
    for (let pass = 0; pass < 8 && this.nt < MAX_TRIS; pass++) {
      const mid = new Map<number, number>()
      const extra: number[] = []
      const key = (a: number, b: number) => Math.min(a, b) * 67108864 + Math.max(a, b)
      for (let t = 0; t < this.nt; t++) {
        if (this.far(t, c, r)) continue
        for (let k = 0; k < 3; k++) {
          const a = this.tri[t * 3 + k]!, b = this.tri[t * 3 + ((k + 1) % 3)]!
          const e = key(a, b)
          if (mid.has(e)) continue
          const ax = this.pos[a * 3]!, ay = this.pos[a * 3 + 1]!, az = this.pos[a * 3 + 2]!
          const bx = this.pos[b * 3]!, by = this.pos[b * 3 + 1]!, bz = this.pos[b * 3 + 2]!
          if (Math.hypot(ax - bx, ay - by, az - bz) <= len) continue
          mid.set(e, this.nv + extra.length / 3)
          extra.push((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2)
        }
      }
      if (!mid.size) break
      any = true
      const pos = new Float64Array((this.nv + extra.length / 3) * 3)
      pos.set(this.pos.subarray(0, this.nv * 3))
      pos.set(extra, this.nv * 3)
      const out: number[] = []
      for (let t = 0; t < this.nt; t++) {
        const v = [this.tri[t * 3]!, this.tri[t * 3 + 1]!, this.tri[t * 3 + 2]!]
        const m = [mid.get(key(v[0]!, v[1]!)), mid.get(key(v[1]!, v[2]!)), mid.get(key(v[2]!, v[0]!))]
        const n = m.filter((x) => x !== undefined).length
        if (n === 0) {
          out.push(v[0]!, v[1]!, v[2]!)
        } else if (n === 3) {
          out.push(v[0]!, m[0]!, m[2]!, m[0]!, v[1]!, m[1]!, m[2]!, m[1]!, v[2]!, m[0]!, m[1]!, m[2]!)
        } else if (n === 1) {
          const k = m.findIndex((x) => x !== undefined)
          const a = v[k]!, b = v[(k + 1) % 3]!, d = v[(k + 2) % 3]!
          out.push(a, m[k]!, d, m[k]!, b, d)
        } else {
          // Two split: the corner between them, then the rest as two triangles.
          const k = m.findIndex((x) => x === undefined)
          const a = v[k]!, b = v[(k + 1) % 3]!, d = v[(k + 2) % 3]!
          const mb = m[(k + 1) % 3]!, md = m[(k + 2) % 3]!
          out.push(mb, d, md, a, b, mb, a, mb, md)
        }
      }
      this.pos = pos
      this.nv += extra.length / 3
      this.tri = Int32Array.from(out)
      this.nt = this.tri.length / 3
    }
    if (any) this.index()
    return any
  }

  /** Whether triangle t is nowhere near the ball (c, r). */
  private far(t: number, c: P3, r: number) {
    const p = this.pos
    const a = this.tri[t * 3]! * 3, b = this.tri[t * 3 + 1]! * 3, d = this.tri[t * 3 + 2]! * 3
    for (let k = 0; k < 3; k++) if (Math.min(p[a + k]!, p[b + k]!, p[d + k]!) > c[k]! + r || Math.max(p[a + k]!, p[b + k]!, p[d + k]!) < c[k]! - r) return true
    return distanceToTriangle(c, [p[a]!, p[a + 1]!, p[a + 2]!], [p[b]!, p[b + 1]!, p[b + 2]!], [p[d]!, p[d + 1]!, p[d + 2]!]) > r
  }
}

function distanceToTriangle(p: P3, a: P3, b: P3, c: P3) {
  const s = (x: P3, y: P3): P3 => [x[0] - y[0], x[1] - y[1], x[2] - y[2]]
  const dot = (x: P3, y: P3) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2]
  const at = (u: P3, ku: number, v: P3, kv: number): number => Math.hypot(a[0] + u[0] * ku + v[0] * kv - p[0], a[1] + u[1] * ku + v[1] * kv - p[1], a[2] + u[2] * ku + v[2] * kv - p[2])
  const ab = s(b, a), ac = s(c, a), ap = s(p, a)
  const d1 = dot(ab, ap), d2 = dot(ac, ap)
  if (d1 <= 0 && d2 <= 0) return at(ab, 0, ac, 0)
  const bp = s(p, b)
  const d3 = dot(ab, bp), d4 = dot(ac, bp)
  if (d3 >= 0 && d4 <= d3) return at(ab, 1, ac, 0)
  const vc = d1 * d4 - d3 * d2
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return at(ab, d1 / (d1 - d3), ac, 0)
  const cp = s(p, c)
  const d5 = dot(ab, cp), d6 = dot(ac, cp)
  if (d6 >= 0 && d5 <= d6) return at(ab, 0, ac, 1)
  const vb = d5 * d2 - d1 * d6
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return at(ab, 0, ac, d2 / (d2 - d6))
  const va = d3 * d6 - d5 * d4
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + d5 - d6)
    return at(ab, 1 - w, ac, w)
  }
  const k = 1 / (va + vb + vc)
  return at(ab, vb * k, ac, vc * k)
}
