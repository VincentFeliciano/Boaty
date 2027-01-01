/**
 * Packs a mesh for drawing: the same triangles and the same picture, for a fraction of the work. An
 * STL names every corner of every triangle on its own, so the graphics card works each point out
 * about six times over. Here each point is there once, and triangles that lie together are next to
 * each other, so what the card has just worked out is used again. All of it is done by Blood.
 */
import { mesh } from '../resin/geo.ts'

export interface PackedMesh {
  position: Float32Array
  /** Only for meshes with smooth shading; flat ones are shaded from the triangle itself. */
  normal: Float32Array | null
  index: Uint32Array
}

/** `normal`: the corners' normals when they are smooth; leave it out for flat triangles. */
export const packMesh = (p: Float32Array, normal: Float32Array | null = null): PackedMesh => mesh.pack(p, normal)
