import type * as THREE from 'three'

/**
 * Modifier parts (settings boxes, support blockers and enforcers, negative parts) sit on the plate
 * beside the model but are not printed: saving, checking and measuring the plate skip them.
 * A traversal that starts at the helper itself still sees it.
 */
export function underHelper(o: THREE.Object3D, root: THREE.Object3D): boolean {
  for (let p: THREE.Object3D | null = o; p && p !== root; p = p.parent) if (p.userData?.role) return true
  return false
}
