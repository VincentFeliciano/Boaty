// Small fixes around three.js's 3MF loader: it ignores the file's unit, and it crashes on a
// metal display property it cannot find.
import { strFromU8, strToU8, unzipSync, zipSync } from 'three/examples/jsm/libs/fflate.module.js'

/** Millimetres per 3MF unit (3MF core spec, "unit" on <model>). */
const UNITS: Record<string, number> = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 }

/** Path of the main model part, from the package relationships (usually 3D/3dmodel.model). */
function rootModelPath(bytes: Uint8Array): string {
  try {
    const rels = unzipSync(bytes, { filter: (f) => f.name === '_rels/.rels' })['_rels/.rels']
    if (rels) {
      const text = strFromU8(rels)
      for (const m of text.matchAll(/<Relationship\b[^>]*>/g)) {
        if (!/Type="[^"]*\/3dmodel"/.test(m[0])) continue
        const target = /Target="([^"]+)"/.exec(m[0])?.[1]
        if (target) return target.replace(/^\//, '')
      }
    }
  } catch {
    // Fall through to the usual name.
  }
  return '3D/3dmodel.model'
}

/** How many millimetres one unit of this 3MF is (1 when the file is in millimetres or says nothing). */
export function threeMfUnitScale(bytes: Uint8Array): number {
  try {
    const path = rootModelPath(bytes)
    const want = path.toLowerCase()
    const files = unzipSync(bytes, { filter: (f) => f.name.toLowerCase() === want })
    const data = Object.values(files)[0]
    if (!data) return 1
    // The unit sits on the <model> element near the start.
    const head = strFromU8(data.subarray(0, 4096))
    const unit = /<model\b[^>]*\bunit\s*=\s*["']([a-z]+)["']/i.exec(head)?.[1]?.toLowerCase()
    return (unit && UNITS[unit]) || 1
  } catch {
    return 1
  }
}

/**
 * The same 3MF without its display-property links (metal and other looks): three.js crashes on
 * one whose properties it cannot read, and the shape is what matters for printing.
 */
export function withoutDisplayProperties(bytes: Uint8Array): Uint8Array {
  const files = unzipSync(bytes)
  for (const name of Object.keys(files)) {
    if (!name.toLowerCase().endsWith('.model')) continue
    const text = strFromU8(files[name]!)
    files[name] = strToU8(
      text
        .replace(/\sdisplaypropertiesid\s*=\s*["'][^"']*["']/g, '')
        // The property blocks themselves too: a malformed one (an undeclared prefix) breaks the XML.
        .replace(/<(?:[\w-]+:)?(pbmetallic|pbspecular|translucent)(texture)?displayproperties\b[\s\S]*?<\/(?:[\w-]+:)?\1\2displayproperties\s*>/gi, '')
        .replace(/<(?:[\w-]+:)?(pbmetallic|pbspecular|translucent)(texture)?displayproperties\b[^>]*\/>/gi, ''),
    )
  }
  return zipSync(files)
}
