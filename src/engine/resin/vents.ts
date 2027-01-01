// Drain holes for suction cups and trapped resin: from where a hollow starts, the shortest way out
// through the model's wall or floor.

export type Vec = [number, number, number]

/** A round hole from `a` (inside the hollow) to `b` (outside), in the model's coordinates. */
export interface Vent {
  a: Vec
  b: Vec
  r: number
}

/** Walls thicker than this aren't worth drilling through (mm). */
const MAX_WALL = 25

/** Distances along a ray where it enters (+1) or leaves (-1) the solid, nearest first. */
function crossings(p: Float32Array, o: Vec, d: Vec): { t: number; w: number }[] {
  const out: { t: number; w: number }[] = []
  for (let i = 0; i + 8 < p.length; i += 9) {
    const ax = p[i]!, ay = p[i + 1]!, az = p[i + 2]!
    const ux = p[i + 3]! - ax, uy = p[i + 4]! - ay, uz = p[i + 5]! - az
    const vx = p[i + 6]! - ax, vy = p[i + 7]! - ay, vz = p[i + 8]! - az
    const hx = d[1] * vz - d[2] * vy, hy = d[2] * vx - d[0] * vz, hz = d[0] * vy - d[1] * vx
    const det = ux * hx + uy * hy + uz * hz
    if (Math.abs(det) < 1e-12) continue
    const f = 1 / det
    const sx = o[0] - ax, sy = o[1] - ay, sz = o[2] - az
    const u = f * (sx * hx + sy * hy + sz * hz)
    if (u < 0 || u > 1) continue
    const qx = sy * uz - sz * uy, qy = sz * ux - sx * uz, qz = sx * uy - sy * ux
    const v = f * (d[0] * qx + d[1] * qy + d[2] * qz)
    if (v < 0 || u + v > 1) continue
    const t = f * (vx * qx + vy * qy + vz * qz)
    if (t > 1e-4) out.push({ t, w: det > 0 ? 1 : -1 })
  }
  return out.sort((a, b) => a.t - b.t)
}

/**
 * One vent for each hollow; null where no wall is thin enough. `at` is a point just inside the
 * hollow where it starts printing. Prefers straight down, then level, on the thinnest wall. With
 * `onPlate` the model prints flat on the plate, so a hole must not come out against it. `find` shoots
 * the rays: the Blood engine brings its own.
 */
export function planVents(p: Float32Array, at: Vec[], r: number, onPlate = false, find = (o: Vec, d: Vec) => crossings(p, o, d)): (Vent | null)[] {
  let plate = -Infinity
  if (onPlate) {
    plate = Infinity
    for (let i = 2; i < p.length; i += 3) plate = Math.min(plate, p[i]!)
  }
  return at.map(([x, y, z]) => {
    // A little up, so a level hole clears the floor it starts on.
    const level: Vec = [x + 1.3e-4, y + 2.1e-4, z + r + 0.05]
    const floor: Vec = [x + 1.3e-4, y + 2.1e-4, z + 0.05]
    let best: { vent: Vent; cost: number } | null = null
    const dirs: Vec[] = [[0, 0, -1]]
    for (let k = 0; k < 24; k++) dirs.push([Math.cos((k / 24) * Math.PI * 2), Math.sin((k / 24) * Math.PI * 2), 0])
    for (let k = 0; k < 12; k++) dirs.push([Math.cos((k / 12) * Math.PI * 2) * 0.7071, Math.sin((k / 12) * Math.PI * 2) * 0.7071, -0.7071])
    for (const d of dirs) {
      const o = d[2] === 0 ? level : floor
      const cross = find(o, d)
      // How deep in the model's own solid it starts: more than nothing inside a hollow Boaty carves.
      let w = -cross.reduce((n, c) => n + c.w, 0)
      let solid = 0
      let from = 0
      for (const c of cross) {
        const was = w
        // Facing the ray = going in.
        w += c.w
        if (was === 0 && w !== 0) from = c.t
        else if (was !== 0 && w === 0) {
          solid += c.t - from
          // The far side of the first wall.
          if (solid > MAX_WALL) break
          // Its lowest edge has to clear the plate, or no air gets in.
          if (o[2] + d[2] * c.t - (d[2] === 0 ? r : 0) < plate + 0.05) break
          const cost = solid * (d[2] === -1 ? 0.7 : 1) + c.t * 0.15
          if (!best || cost < best.cost) best = { vent: { a: o, b: [o[0] + d[0] * (c.t + 0.1), o[1] + d[1] * (c.t + 0.1), o[2] + d[2] * (c.t + 0.1)], r }, cost }
          break
        }
      }
    }
    return best?.vent ?? null
  })
}

/** A vent as overlapping balls: centre and radius. */
export function ventBalls(v: Vent): { x: number; y: number; z: number; r: number }[] {
  const len = Math.hypot(v.b[0] - v.a[0], v.b[1] - v.a[1], v.b[2] - v.a[2])
  const n = Math.max(1, Math.ceil(len / (v.r / 4)))
  return Array.from({ length: n + 1 }, (_, i) => {
    const k = i / n
    return { x: v.a[0] + (v.b[0] - v.a[0]) * k, y: v.a[1] + (v.b[1] - v.a[1]) * k, z: v.a[2] + (v.b[2] - v.a[2]) * k, r: v.r }
  })
}
