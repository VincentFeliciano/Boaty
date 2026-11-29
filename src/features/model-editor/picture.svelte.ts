// Pictures (PNG, JPEG, WebP, SVG…) into models: a lithophane or relief as a new model, or a logo
// traced from the picture and raised from, cut into, or added beside the selected part.
import { write3mf } from '../../engine/exporters/threemf'
import { imageOutlines, rasterFromRGBA, reliefSolid, hasTransparency, type Raster, type ReliefOptions } from '../../engine/geometry/image'
import { runCsg } from '../../engine/geometry/runCsg'
import { openProjectPlate, writeTextOnPart, ws } from '../workspace/store.svelte'

export interface Picture {
  name: string
  raster: Raster
  /** For showing it: a small data URL. */
  thumb: string
  svg: boolean
  clear: boolean
}

export const picture = $state({
  current: null as Picture | null,
  busy: false,
  error: null as string | null,
  /** Ask the Modify panel to open its Picture section. */
  open: false,
})

const MAX_BYTES = 40 * 1024 * 1024

/** Reads a picture file into pixels (SVGs drawn at a size good for tracing). */
export async function loadPicture(file: File): Promise<Picture> {
  if (file.size > MAX_BYTES) throw new Error('That picture is too large (40 MB at most).')
  const svg = /\.svg$/i.test(file.name) || file.type === 'image/svg+xml'
  if (!svg && !/^image\//.test(file.type) && !/\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name)) throw new Error('Choose a picture: PNG, JPEG, WebP, GIF, BMP or SVG.')
  const url = URL.createObjectURL(svg ? new Blob([await file.text()], { type: 'image/svg+xml' }) : file)
  try {
    const img = new Image()
    img.decoding = 'async'
    img.src = url
    await img.decode().catch(() => {
      throw new Error("That picture couldn't be read.")
    })
    let w = img.naturalWidth || 1024
    let h = img.naturalHeight || 1024
    // Vector art is drawn large for smooth outlines; photos are capped so big ones stay quick.
    const want = svg ? 1400 : Math.min(2400, Math.max(w, h))
    const k = want / Math.max(w, h)
    w = Math.max(1, Math.round(w * k))
    h = Math.max(1, Math.round(h * k))
    const canvas = new OffscreenCanvas(w, h)
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    ctx.drawImage(img, 0, 0, w, h)
    const raster = rasterFromRGBA(ctx.getImageData(0, 0, w, h).data, w, h)
    const tk = Math.min(1, 160 / Math.max(w, h))
    const small = new OffscreenCanvas(Math.max(1, Math.round(w * tk)), Math.max(1, Math.round(h * tk)))
    small.getContext('2d')!.drawImage(canvas, 0, 0, small.width, small.height)
    const blob = await small.convertToBlob({ type: 'image/png' })
    const thumb = await new Promise<string>((res) => {
      const fr = new FileReader()
      fr.onload = () => res(String(fr.result))
      fr.readAsDataURL(blob)
    })
    return { name: file.name.replace(/\.[^.]+$/, '').slice(0, 80) || 'picture', raster, thumb, svg, clear: hasTransparency(raster) }
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Opens a picture chosen by the person (a file chooser). */
export function choosePicture(): Promise<Picture | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/png,image/jpeg,image/webp,image/gif,image/bmp,image/svg+xml,.svg'
    input.onchange = async () => {
      const f = input.files?.[0]
      if (!f) return resolve(null)
      picture.error = null
      try {
        picture.current = await loadPicture(f)
        resolve(picture.current)
      } catch (err) {
        picture.error = (err as Error).message
        resolve(null)
      }
    }
    input.click()
  })
}

async function run(fn: () => Promise<void>) {
  picture.busy = true
  picture.error = null
  try {
    await fn()
  } catch (err) {
    picture.error = (err as Error).message
  } finally {
    picture.busy = false
  }
}

/** A lithophane or relief of the picture, opened as a new model. */
export function makeRelief(o: ReliefOptions) {
  const p = picture.current
  if (!p) return Promise.resolve()
  return run(async () => {
    await new Promise((r) => setTimeout(r, 20))
    const tris = reliefSolid(p.raster, o)
    const name = `${p.name} ${o.mode}`
    const ok = await openProjectPlate(`${name}.3mf`, write3mf([{ name, positions: tris }], name), [{ name }])
    if (!ok) throw new Error("The model couldn't be opened.")
  })
}

export interface LogoOptions {
  heightMm: number
  depth: number
  threshold: number
  invert: boolean
  /** On the selected part (raised, cut in, or beside it), or a model of its own. */
  mode: 'emboss' | 'engrave' | 'separate' | 'new'
  place: 'top' | 'front'
}

/** The picture's shapes, traced and made solid. */
export function makeLogo(o: LogoOptions) {
  const p = picture.current
  if (!p) return Promise.resolve()
  return run(async () => {
    const outlines = imageOutlines(p.raster, { heightMm: o.heightMm, threshold: o.threshold, invert: o.invert })
    if (!outlines.length) throw new Error('Nothing to trace in that picture: try another threshold or Invert.')
    if (o.mode === 'new' || !ws.activeId) {
      const [tris] = await runCsg({ op: 'extrude', outlines, height: o.depth })
      const ok = await openProjectPlate(`${p.name}.3mf`, write3mf([{ name: p.name, positions: tris! }], p.name), [{ name: p.name }])
      if (!ok) throw new Error("The model couldn't be opened.")
      return
    }
    await writeTextOnPart({ text: p.name, font: '', bold: false, size: o.heightMm, depth: o.depth, place: o.place, mode: o.mode, outlines })
  })
}

/** From the empty workspace: pick a picture, make a lithophane with everyday settings, and open the Picture tools to adjust it. */
export async function pictureToModel() {
  const p = await choosePicture()
  if (!p) return
  await makeRelief({ mode: 'lithophane', widthMm: 100, minMm: 0.8, maxMm: 3, border: 3 })
  if (ws.layout !== 'split') ws.layout = 'workspace'
  ws.sidebarTab = 'model'
  picture.open = true
}
