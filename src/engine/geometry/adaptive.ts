// Variable layer height: thin layers where the surface is gently sloped or curved (where thick
// layers show steps), thick layers on straight walls. The result is a list of height bands, each
// with one layer height, which the slicer gets as height ranges. Pure, so it runs in tests.

export interface LayerBand {
  from: number
  to: number
  height: number
}

/**
 * `tris`: world triangles (9 floats each, z up, model resting on z = 0).
 * `quality` 0–1: 1 keeps the steps smallest (more thin layers), 0 prints faster.
 */
export function adaptiveLayers(tris: Float32Array, minH: number, maxH: number, quality: number): LayerBand[] {
  const n = Math.floor(tris.length / 9)
  if (!n || !(maxH > minH)) return []
  let top = 0
  for (let i = 2; i < tris.length; i += 3) if (tris[i]! > top) top = tris[i]!
  if (top <= 0) return []
  // The largest step (cusp) allowed at the surface, mm.
  const cusp = minH * 0.5 + (maxH * 0.5 - minH * 0.5) * (1 - Math.min(1, Math.max(0, quality)))
  const BIN = 0.05
  const bins = Math.ceil(top / BIN) + 1
  const need = new Float32Array(bins).fill(maxH)
  for (let t = 0; t < n; t++) {
    const o = t * 9
    const ax = tris[o]!, ay = tris[o + 1]!, az = tris[o + 2]!
    const ux = tris[o + 3]! - ax, uy = tris[o + 4]! - ay, uz = tris[o + 5]! - az
    const vx = tris[o + 6]! - ax, vy = tris[o + 7]! - ay, vz = tris[o + 8]! - az
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const len = Math.hypot(nx, ny, nz)
    if (!len) continue
    const c = Math.abs(nz / len)
    // Walls (c ≈ 0) can take thick layers; exactly flat faces print flat at any height.
    if (c < 0.02 || c > 0.995) continue
    const h = Math.max(minH, Math.min(maxH, cusp / c))
    const z0 = Math.min(az, tris[o + 5]!, tris[o + 8]!)
    const z1 = Math.max(az, tris[o + 5]!, tris[o + 8]!)
    for (let b = Math.max(0, Math.floor(z0 / BIN)); b <= Math.min(bins - 1, Math.ceil(z1 / BIN)); b++) if (h < need[b]!) need[b] = h
  }
  // Walk up the model, each layer as thick as everything it covers allows.
  const STEP = 0.02
  const q = (h: number) => Math.max(minH, Math.min(maxH, Math.round(h / STEP) * STEP))
  const layers: { z: number; h: number }[] = []
  let z = 0
  while (z < top - 1e-6) {
    let h = maxH
    for (let b = Math.floor(z / BIN); b <= Math.min(bins - 1, Math.ceil((z + h) / BIN)); b++) h = Math.min(h, need[b]!)
    h = q(Math.min(h, Math.max(minH, top - z)))
    layers.push({ z, h })
    z += h
  }
  // Merge runs of equal height into bands; very short bands join their neighbour.
  const bands: LayerBand[] = []
  for (const l of layers) {
    const last = bands[bands.length - 1]
    if (last && Math.abs(last.height - l.h) < 1e-6) last.to = l.z + l.h
    else bands.push({ from: l.z, to: l.z + l.h, height: l.h })
  }
  const merged: LayerBand[] = []
  for (const b of bands) {
    const last = merged[merged.length - 1]
    if (last && b.to - b.from < 0.6) {
      last.to = b.to
      last.height = Math.min(last.height, b.height)
    } else merged.push({ ...b })
  }
  return merged.map((b) => ({ from: +b.from.toFixed(3), to: +b.to.toFixed(3), height: +b.height.toFixed(2) }))
}
