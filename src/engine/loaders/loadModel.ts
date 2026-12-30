import * as THREE from 'three'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js'
import { ThreeMFLoader } from 'three/examples/jsm/loaders/3MFLoader.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { VRMLLoader } from 'three/examples/jsm/loaders/VRMLLoader.js'
import type { ModelFile } from '../../types/ipc'
import { countTriangles } from '../geometry/stats'
import { threeMfUnitScale, withoutDisplayProperties } from './threemfFixes'
import { plyTristripIndices } from './plyStrips'
import { readSlicer3mf, type HelperKind, type ImportedObject, type Slicer3mf } from './slicer3mf'

export function defaultMaterial() {
  return new THREE.MeshStandardMaterial({
    color: '#B9BFC7',
    roughness: 0.55,
    metalness: 0.05,
    side: THREE.DoubleSide,
  })
}

function hasUsableNormals(geo: THREE.BufferGeometry) {
  const n = geo.getAttribute('normal')
  if (!n) return false
  for (let i = 0; i < Math.min(n.count, 64); i++) if (n.getX(i) || n.getY(i) || n.getZ(i)) return true
  return false
}

function meshFromGeometry(geo: THREE.BufferGeometry) {
  if (!hasUsableNormals(geo)) geo.computeVertexNormals()
  const mat = defaultMaterial()
  if (geo.getAttribute('color')) mat.vertexColors = true
  return new THREE.Mesh(geo, mat)
}

/** Spots STL files whose size doesn't match their declared triangle count (truncated/corrupt). */
function stlWarnings(buf: ArrayBuffer): string[] {
  if (buf.byteLength < 84) return ['The STL file is shorter than a valid header.']
  const head = new TextDecoder().decode(new Uint8Array(buf, 0, Math.min(buf.byteLength, 512))).trimStart()
  const declared = new DataView(buf).getUint32(80, true)
  const expected = 84 + declared * 50
  if (expected === buf.byteLength) return []
  if (head.startsWith('solid')) {
    const text = new TextDecoder().decode(buf)
    if (!/endsolid/.test(text.slice(-2048))) return ['The ASCII STL ends without "endsolid"; the file is probably truncated.']
    return []
  }
  if (buf.byteLength < expected) {
    return [`The STL declares ${declared.toLocaleString()} triangles but only ${Math.floor((buf.byteLength - 84) / 50).toLocaleString()} are present. The download is truncated or corrupt.`]
  }
  return [`The STL has ${(buf.byteLength - expected).toLocaleString()} unexpected trailing bytes.`]
}

export interface ParsedModel {
  root: THREE.Object3D
  warnings: string[]
  /** The filaments a 3MF was made for, when it uses several; its parts count from 1 into this. */
  filaments?: Slicer3mf['filaments']
  /** The file's plates, when it has more than one. */
  plates?: string[]
}

/** What a part from a slicer's 3MF brings along (in its userData until it is on the plate). */
export type ImportedPart = Pick<ImportedObject, 'pieces' | 'paint' | 'codes'> & { role?: HelperKind; filament?: number }

/** One mesh for each piece, so each can show its own colour. */
export function pieceMeshes(tris: Float32Array, pieces: { count: number }[]): THREE.Group {
  const g = new THREE.Group()
  let at = 0
  for (const p of pieces) {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(tris.slice(at * 9, (at + p.count) * 9), 3))
    g.add(meshFromGeometry(geo))
    at += p.count
  }
  return g
}

/** A plate of a slicer's 3MF: one group for each object and helper part. */
function importedRoot(plate: Slicer3mf['plates'][number]): THREE.Group {
  const root = new THREE.Group()
  const put = (name: string, tris: Float32Array, part: ImportedPart) => {
    if (!tris.length) return
    const g = pieceMeshes(tris, part.pieces)
    g.name = name
    g.userData.imported = part
    root.add(g)
  }
  for (const o of plate.objects) {
    put(o.name, o.tris, { pieces: o.pieces, paint: o.paint, codes: o.codes })
    for (const h of o.helpers) put(h.name, h.tris, { pieces: [{ name: h.name, count: h.tris.length / 9, filament: h.filament ?? 1 }], paint: {}, codes: {}, role: h.kind, filament: h.filament })
  }
  return root
}

/**
 * Parses an untrusted model file into a scene object. Throws a readable error for
 * empty or corrupt files. A file that loads is not necessarily printable.
 */
export async function parseModel(file: ModelFile): Promise<ParsedModel> {
  const bytes = file.data
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  if (buf.byteLength === 0) throw new Error('The file is empty.')

  let root: THREE.Object3D
  const warnings: string[] = []
  switch (file.format) {
    case 'stl': {
      // A file shorter than a binary header can only be ASCII; three.js would read past its end.
      const short = buf.byteLength < 84
      if (short && !/^\s*solid/.test(new TextDecoder().decode(buf))) throw new Error('The STL file is shorter than a valid header.')
      if (!short) warnings.push(...stlWarnings(buf))
      // (Padded with spaces: three.js still looks at byte 80 before deciding it is text.)
      root = meshFromGeometry(new STLLoader().parse(short ? new TextEncoder().encode(new TextDecoder().decode(buf).padEnd(100, ' ')).buffer : buf))
      break
    }
    case 'ply': {
      const geo = new PLYLoader().parse(buf)
      // The loader skips "tristrips" surfaces (older scans): read them so they open as solids.
      if (!geo.index) {
        const strips = plyTristripIndices(bytes)
        if (strips?.length) {
          geo.setIndex(strips)
          geo.deleteAttribute('normal')
        }
      }
      // PLY files with faces come back indexed; without faces they are point clouds.
      if (geo.index) root = meshFromGeometry(geo)
      else root = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.6, color: '#B9BFC7' }))
      break
    }
    case 'obj': {
      root = new OBJLoader().parse(new TextDecoder().decode(buf))
      // OBJ without a material library gets flat white; use the workspace material instead.
      root.traverse((o) => {
        const mesh = o as THREE.Mesh
        if (mesh.isMesh) {
          if (!hasUsableNormals(mesh.geometry)) mesh.geometry.computeVertexNormals()
          mesh.material = defaultMaterial()
        }
      })
      break
    }
    case '3mf': {
      // Colours, painted areas, helper parts and plates from a slicer's project. Anything it can't follow opens as plain shapes.
      let made: Slicer3mf | null = null
      try {
        made = readSlicer3mf(bytes)
      } catch (err) {
        console.warn(`3mf colours: ${(err as Error).message}`)
      }
      if (made) {
        root = importedRoot(made.plates[Math.min(made.plates.length - 1, Math.max(0, file.plate ?? 0))]!)
        if (countTriangles(root) > 0) {
          return { root, warnings, ...(made.filaments.length > 1 ? { filaments: made.filaments } : {}), ...(made.plates.length > 1 ? { plates: made.plates.map((p) => p.name) } : {}) }
        }
      }
      try {
        root = new ThreeMFLoader().parse(buf)
      } catch (err) {
        // A broken display property (a metal look) should not stop the shape from opening.
        const plain = withoutDisplayProperties(bytes)
        try {
          root = new ThreeMFLoader().parse(plain.buffer.slice(plain.byteOffset, plain.byteOffset + plain.byteLength) as ArrayBuffer)
        } catch {
          throw err
        }
        warnings.push('The file’s colours and finishes could not be read, so it opened without them.')
      }
      // three.js reads every 3MF as millimetres; scale files saved in other units.
      const scale = threeMfUnitScale(bytes)
      if (scale !== 1) root.scale.multiplyScalar(scale)
      break
    }
    case 'glb':
    case 'gltf': {
      const gltf = await new GLTFLoader().parseAsync(file.format === 'gltf' ? new TextDecoder().decode(buf) : buf, '')
      root = gltf.scene
      // glTF is Y-up; stand it upright on the Z-up build plate.
      root.rotation.x = Math.PI / 2
      break
    }
    case 'wrl': {
      root = new VRMLLoader().parse(new TextDecoder().decode(buf), '')
      // Only the shapes: VRML scenes can carry lights, backgrounds and viewpoints too.
      const drop: THREE.Object3D[] = []
      root.traverse((o) => {
        const mesh = o as THREE.Mesh
        if ((o as THREE.Light).isLight || (o as THREE.Camera).isCamera || (mesh.isMesh && (mesh.geometry as THREE.SphereGeometry).type === 'SphereGeometry' && (mesh.material as THREE.Material).side === THREE.BackSide)) drop.push(o)
        else if (mesh.isMesh) {
          if (!hasUsableNormals(mesh.geometry)) mesh.geometry.computeVertexNormals()
          const old = mesh.material as THREE.MeshStandardMaterial
          const mat = defaultMaterial()
          if (old?.color && !old.color.equals(new THREE.Color(1, 1, 1))) mat.color.copy(old.color)
          if (mesh.geometry.getAttribute('color')) mat.vertexColors = true
          mesh.material = mat
        }
      })
      for (const o of drop) o.removeFromParent()
      // VRML is Y-up like glTF; stand it upright on the Z-up build plate.
      root.rotation.x = Math.PI / 2
      break
    }
    default:
      throw new Error(`Unsupported format: ${file.format}`)
  }

  if (countTriangles(root) === 0 && !(root as THREE.Points).isPoints) {
    throw new Error('The file contains no triangles.')
  }
  const box = new THREE.Box3().setFromObject(root)
  if (box.isEmpty() || !Number.isFinite(box.min.x) || !Number.isFinite(box.max.x)) {
    throw new Error('The file has no valid geometry.')
  }
  return { root, warnings }
}
