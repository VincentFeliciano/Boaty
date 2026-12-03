// A resin printer's build platform, drawn under the supports: an anodised aluminium plate the size
// of the printer's screen with a laser-engraved face where the raft sticks, and on its back the
// mounting block, levelling screws, the arm to the Z axis and the knob that locks it on.
// Modelled after real plates (Elegoo, Anycubic, Phrozen look much alike), not a photo of one.

import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'

/** How thick the plate is (mm); its engraved face is at z = 0 and the rest is below. */
export const PLATE_THICK = 9

let engraving: THREE.CanvasTexture | null = null

/**
 * One seamless tile of the laser engraving: patches of fine parallel grooves turned alternately
 * this way and that, a woven look that gives the first layers something to grip.
 */
function engravedTile(): THREE.CanvasTexture {
  if (engraving) return engraving
  const n = 512
  const c = document.createElement('canvas')
  c.width = c.height = n
  const g = c.getContext('2d')!
  g.fillStyle = '#9aa0a8'
  g.fillRect(0, 0, n, n)
  const cell = n / 2
  const gap = cell / 8
  for (let i = 0; i < 2; i++)
    for (let j = 0; j < 2; j++) {
      g.save()
      g.beginPath()
      g.rect(i * cell, j * cell, cell, cell)
      g.clip()
      g.translate(i * cell, j * cell)
      // Neighbouring patches run crosswise, like a basket weave.
      const flip = (i + j) % 2 === 1
      g.strokeStyle = '#4c525a'
      g.lineWidth = gap * 0.42
      g.lineCap = 'butt'
      for (let k = -cell; k <= 2 * cell; k += gap) {
        g.beginPath()
        if (flip) {
          g.moveTo(k, 0)
          g.lineTo(k + cell, cell)
        } else {
          g.moveTo(k, cell)
          g.lineTo(k + cell, 0)
        }
        g.stroke()
      }
      g.restore()
    }
  // A faint seam where the laser's patches meet.
  g.strokeStyle = 'rgba(90,96,104,0.55)'
  g.lineWidth = 3
  g.strokeRect(0, 0, n, n)
  g.beginPath()
  g.moveTo(cell, 0)
  g.lineTo(cell, n)
  g.moveTo(0, cell)
  g.lineTo(n, cell)
  g.stroke()
  const t = new THREE.CanvasTexture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  engraving = t
  return t
}

function roundedRect(w: number, d: number, r: number): THREE.Shape {
  const s = new THREE.Shape()
  const x = -w / 2
  const y = -d / 2
  s.moveTo(x + r, y)
  s.lineTo(x + w - r, y)
  s.quadraticCurveTo(x + w, y, x + w, y + r)
  s.lineTo(x + w, y + d - r)
  s.quadraticCurveTo(x + w, y + d, x + w - r, y + d)
  s.lineTo(x + r, y + d)
  s.quadraticCurveTo(x, y + d, x, y + d - r)
  s.lineTo(x, y + r)
  s.quadraticCurveTo(x, y, x + r, y)
  return s
}

/**
 * The build platform for a screen of w × d mm, engraved face up at z = 0 (just under the raft).
 * `env` is a reflection map for the metal; without one it is lit by the scene's lights alone.
 */
export function buildPlate(w: number, d: number, env: THREE.Texture | null = null): THREE.Group {
  const group = new THREE.Group()
  // Plates are a little larger than the screen they print over.
  const W = w + 8
  const D = d + 8
  const bevel = 1.2
  const metal = (color: number, roughness: number) => new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.8, envMap: env, envMapIntensity: 0.4 })

  // The plate: a rounded slab with softened edges.
  const shape = roundedRect(W - 2 * bevel, D - 2 * bevel, 7)
  const body = new THREE.ExtrudeGeometry(shape, { depth: PLATE_THICK - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 4, curveSegments: 10 })
  body.translate(0, 0, -PLATE_THICK + bevel)
  const plate = new THREE.Mesh(body, metal(0x8a9099, 0.45))
  group.add(plate)

  // The engraved face, laid on the top of the slab. Its UVs are millimetres, so the pattern keeps
  // its real size on any printer: a 20 mm tile.
  const face = new THREE.ShapeGeometry(roundedRect(W - 2 * bevel, D - 2 * bevel, 7), 10)
  const tile = engravedTile()
  const faceMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: tile,
    bumpMap: tile,
    bumpScale: 1.4,
    roughness: 0.55,
    metalness: 0.7,
    envMap: env,
    envMapIntensity: 0.35,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
  })
  faceMat.map!.repeat.set(1 / 20, 1 / 20)
  const top = new THREE.Mesh(face, faceMat)
  top.position.z = 0.001
  group.add(top)

  // The mount on the back, scaled to the plate so a small printer gets a small one.
  const k = THREE.MathUtils.clamp(Math.min(W, D) / 125, 0.6, 1.15)
  const below = -PLATE_THICK
  const blockW = Math.min(W * 0.55, 92 * k)
  const blockD = Math.min(D * 0.62, 62 * k)
  const blockH = 7 * k
  const block = new THREE.Mesh(new RoundedBoxGeometry(blockW, blockD, blockH, 4, 2 * k), metal(0x7c838c, 0.4))
  block.position.z = below - blockH / 2 + 0.2
  group.add(block)

  // Four levelling screws, black hex-socket heads near the block's corners.
  const black = new THREE.MeshStandardMaterial({ color: 0x1b1d21, roughness: 0.38, metalness: 0.6, envMap: env, envMapIntensity: 0.6 })
  const headR = 3.6 * k
  const head = new THREE.CylinderGeometry(headR, headR, 3.4 * k, 28)
  head.rotateX(Math.PI / 2)
  const socket = new THREE.CylinderGeometry(1.6 * k, 1.6 * k, 0.6, 6)
  socket.rotateX(Math.PI / 2)
  const socketMat = new THREE.MeshStandardMaterial({ color: 0x050607, roughness: 0.9 })
  for (const sx of [-1, 1])
    for (const sy of [-1, 1]) {
      const at = new THREE.Vector3(sx * (blockW / 2 - headR - 3 * k), sy * (blockD / 2 - headR - 3 * k), below - blockH - 1.5 * k)
      const h = new THREE.Mesh(head, black)
      h.position.copy(at)
      const s = new THREE.Mesh(socket, socketMat)
      s.position.copy(at).setZ(at.z - 1.5 * k)
      group.add(h, s)
    }

  // The arm up to the Z axis: an upright bracket from the middle of the block.
  const armW = 34 * k
  const armD = 16 * k
  const armH = 52 * k
  const arm = new THREE.Mesh(new RoundedBoxGeometry(armW, armD, armH, 4, 2.5 * k), metal(0x737a83, 0.42))
  arm.position.set(0, blockD * 0.1, below - blockH - armH / 2 + 1)
  group.add(arm)
  // The slot the gantry's tongue slides into.
  const slot = new THREE.Mesh(new RoundedBoxGeometry(armW * 0.5, armD * 0.3, armH * 0.55, 3, 1.2 * k), new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.8 }))
  slot.position.set(0, arm.position.y + armD / 2 - armD * 0.1, arm.position.z - armH * 0.18)
  group.add(slot)

  // The knob that locks the plate on: knurled black, on the front of the arm.
  const knobR = 10 * k
  const knob = new THREE.Mesh(new THREE.CylinderGeometry(knobR, knobR, 11 * k, 36, 1), knurled(black.clone()))
  knob.position.set(0, arm.position.y - armD / 2 - 5 * k, arm.position.z - armH * 0.15)
  const cap = new THREE.Mesh(new THREE.SphereGeometry(knobR * 0.98, 36, 12, 0, Math.PI * 2, 0, Math.PI / 2), black)
  cap.scale.y = 0.28
  cap.position.set(0, knob.position.y - 5.5 * k, knob.position.z)
  cap.rotation.x = Math.PI
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(3.5 * k, 3.5 * k, 6 * k, 20), metal(0xc3c8ce, 0.3))
  stem.position.set(0, arm.position.y - armD / 2 + 1, knob.position.z)
  group.add(knob, cap, stem)

  return group
}

/** Fine ridges around a knob, made with a bump map that wraps once around it. */
function knurled(mat: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  const c = document.createElement('canvas')
  c.width = 256
  c.height = 8
  const g = c.getContext('2d')!
  g.fillStyle = '#fff'
  g.fillRect(0, 0, 256, 8)
  g.fillStyle = '#000'
  for (let x = 0; x < 256; x += 8) g.fillRect(x, 0, 3, 8)
  const t = new THREE.CanvasTexture(c)
  t.wrapS = THREE.RepeatWrapping
  t.repeat.set(1, 1)
  mat.bumpMap = t
  mat.bumpScale = 2
  return mat
}
