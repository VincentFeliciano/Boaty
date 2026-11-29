// Skipping one object part-way through a USB print. Slicers label each object's moves
// ("; printing object NAME id:N copy C" … "; stop printing object …"); skipping drops that
// object's moves from the rest of the file and, where its block ends, puts the extruder and Z
// back where the printer expects them. Pure, so tests can check it.

export interface PrintObject {
  key: string
  name: string
}

export interface LabeledGcode {
  /** Sendable lines (comments stripped). */
  lines: string[]
  /** Index into `objects` for each line, or -1 outside any object. */
  objectOf: Int32Array
  objects: PrintObject[]
}

const START = /^;\s*printing object (.+?) id:(\d+) copy (\d+)/
const STOP = /^;\s*stop printing object/

export function labelObjects(text: string): LabeledGcode {
  const lines: string[] = []
  const owner: number[] = []
  const objects: PrintObject[] = []
  const index = new Map<string, number>()
  let cur = -1
  for (const raw of text.split('\n')) {
    const t = raw.trim()
    if (t.startsWith(';')) {
      const m = START.exec(t)
      if (m) {
        const key = `${m[2]}.${m[3]}`
        let k = index.get(key)
        if (k === undefined) {
          k = objects.length
          objects.push({ key, name: m[3] === '0' ? m[1]! : `${m[1]} (copy ${Number(m[3]) + 1})` })
          index.set(key, k)
        }
        cur = k
      } else if (STOP.test(t)) cur = -1
      continue
    }
    const semi = t.indexOf(';')
    const line = (semi >= 0 ? t.slice(0, semi) : t).trim()
    if (!line) continue
    lines.push(line)
    owner.push(cur)
  }
  return { lines, objectOf: Int32Array.from(owner), objects }
}

/** What the printer's position state is after a line: absolute/relative E, E and Z. */
export interface MotionState {
  absE: boolean
  absXYZ: boolean
  e: number
  z: number
}

export const freshState = (): MotionState => ({ absE: true, absXYZ: true, e: 0, z: 0 })

const num = (line: string, letter: string) => {
  const m = new RegExp(`(?:^|\\s)${letter}(-?[\\d.]+)`, 'i').exec(line)
  return m ? parseFloat(m[1]!) : undefined
}

export function track(st: MotionState, line: string) {
  const u = line.toUpperCase()
  const cmd = u.split(/\s/, 1)[0]
  if (cmd === 'G0' || cmd === 'G1' || cmd === 'G2' || cmd === 'G3') {
    const E = num(u, 'E')
    const Z = num(u, 'Z')
    if (E !== undefined) st.e = st.absE ? E : st.e + E
    if (Z !== undefined) st.z = st.absXYZ ? Z : st.z + Z
  } else if (cmd === 'M82') st.absE = true
  else if (cmd === 'M83') st.absE = false
  else if (cmd === 'G90') {
    st.absXYZ = true
    st.absE = true
  } else if (cmd === 'G91') {
    st.absXYZ = false
    st.absE = false
  } else if (cmd === 'G92') {
    const E = num(u, 'E')
    const Z = num(u, 'Z')
    if (E !== undefined) st.e = E
    if (Z !== undefined) st.z = Z
  }
}

const isMove = (line: string) => /^G[0-3](\s|$)/i.test(line)

/**
 * Drops object `obj`'s moves from line `from` on (other commands such as fan and temperature
 * stay). Where a skipped block ends, absolute E is reset with G92 and Z restored, so the next
 * object prints exactly as sliced. Returns the new tail to replace lines[from…].
 */
export function withoutObject(g: LabeledGcode, from: number, obj: number, state: MotionState): LabeledGcode {
  const st = { ...state }
  const lines = g.lines.slice(0, from)
  const owner = Array.from(g.objectOf.subarray(0, from))
  let skipped = false
  let zBefore = st.z
  let eBefore = st.e
  for (let i = from; i < g.lines.length; i++) {
    const line = g.lines[i]!
    const mine = g.objectOf[i] === obj
    if (mine && isMove(line)) {
      if (!skipped) {
        zBefore = st.z
        eBefore = st.e
      }
      track(st, line)
      skipped = true
      continue
    }
    if (skipped && !mine) {
      // Leaving the skipped block: the printer is still where it was before it.
      if (st.absE && st.e !== eBefore) {
        lines.push(`G92 E${+st.e.toFixed(5)}`)
        owner.push(-1)
      }
      if (st.z !== zBefore) {
        lines.push(st.absXYZ ? `G0 Z${+st.z.toFixed(3)}` : `G0 Z${+(st.z - zBefore).toFixed(3)}`)
        owner.push(-1)
      }
      skipped = false
    }
    track(st, line)
    lines.push(line)
    owner.push(g.objectOf[i]!)
  }
  return { lines, objectOf: Int32Array.from(owner), objects: g.objects }
}
