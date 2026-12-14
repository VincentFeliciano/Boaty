// Pre-supported STL: the model raised to where the supports hold it, with the supports and raft,
// as one binary STL that any slicer (Chitubox, Lychee, Boaty itself…) opens ready to print.

/** Binary STL to non-indexed triangle positions. */
export function stlPositions(stl: Uint8Array): Float32Array {
  if (stl.byteLength < 84) return new Float32Array(0)
  const view = new DataView(stl.buffer, stl.byteOffset, stl.byteLength)
  const n = Math.min(view.getUint32(80, true), Math.floor((stl.byteLength - 84) / 50))
  const out = new Float32Array(n * 9)
  for (let t = 0; t < n; t++) {
    const o = 84 + t * 50 + 12
    for (let k = 0; k < 9; k++) out[t * 9 + k] = view.getFloat32(o + k * 4, true)
  }
  return out
}

/** Triangle positions to a binary STL, with a face normal worked out for each triangle. */
export function writeStl(parts: Float32Array[], header = 'Boaty'): Uint8Array {
  const count = parts.reduce((n, p) => n + Math.floor(p.length / 9), 0)
  const buf = new ArrayBuffer(84 + count * 50)
  const view = new DataView(buf)
  const head = new TextEncoder().encode(header.slice(0, 80))
  new Uint8Array(buf, 0, head.length).set(head)
  view.setUint32(80, count, true)
  let o = 84
  for (const p of parts) {
    for (let i = 0; i + 9 <= p.length; i += 9) {
      const ux = p[i + 3]! - p[i]!, uy = p[i + 4]! - p[i + 1]!, uz = p[i + 5]! - p[i + 2]!
      const vx = p[i + 6]! - p[i]!, vy = p[i + 7]! - p[i + 1]!, vz = p[i + 8]! - p[i + 2]!
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
      const len = Math.hypot(nx, ny, nz) || 1
      nx /= len
      ny /= len
      nz /= len
      view.setFloat32(o, nx, true)
      view.setFloat32(o + 4, ny, true)
      view.setFloat32(o + 8, nz, true)
      for (let k = 0; k < 9; k++) view.setFloat32(o + 12 + k * 4, p[i + k]!, true)
      view.setUint16(o + 48, 0, true)
      o += 50
    }
  }
  return new Uint8Array(buf)
}

/**
 * The model (binary STL, as placed in the workspace) with its supports: the model is raised so its
 * lowest point sits `lift` mm above the plate, where the supports were built to meet it. Supports
 * are already in those coordinates (plate at z = 0), so they go in as they are.
 */
export function supportedStl(model: Uint8Array, supports: Float32Array, lift: number): Uint8Array {
  const p = stlPositions(model)
  let minZ = Infinity
  for (let i = 2; i < p.length; i += 3) minZ = Math.min(minZ, p[i]!)
  if (!Number.isFinite(minZ)) throw new Error('There is no model to save.')
  const up = lift - minZ
  for (let i = 2; i < p.length; i += 3) p[i] = p[i]! + up
  return writeStl([p, supports], 'Boaty pre-supported model')
}
