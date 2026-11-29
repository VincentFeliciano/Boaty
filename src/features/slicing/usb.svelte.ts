import type { Temps } from '../../engine/serial/marlin'
import { streamGcode, type StreamControl } from '../../engine/serial/stream'
import { usbFinished } from '../workshop/workshop.svelte'

/**
 * Prints over a USB cable: streams G-code to Marlin-compatible firmware line by line.
 * The app window must stay open for the whole print.
 */
export type UsbStatus = 'idle' | 'connecting' | 'printing' | 'paused' | 'stopping' | 'done' | 'error'

export const usb = $state({
  status: 'idle' as UsbStatus,
  name: '',
  sent: 0,
  total: 0,
  temps: {} as Temps,
  message: '',
  startedAt: 0,
  /** Labelled objects in the file (when there is more than one), for skipping one. */
  objects: [] as { name: string; skipped: boolean }[],
})

let ctl: StreamControl = { paused: false, cancelled: false, skip: [] }

export const usbActive = () => usb.status === 'connecting' || usb.status === 'printing' || usb.status === 'paused' || usb.status === 'stopping'

export function pauseUsb(on: boolean) {
  if (!usbActive()) return
  ctl.paused = on
  usb.status = on ? 'paused' : 'printing'
}

/** Stops printing one object; the rest of the plate carries on. */
export function skipUsbObject(index: number) {
  if (!usbActive() || !usb.objects[index] || usb.objects[index]!.skipped) return
  ctl.skip = [...(ctl.skip ?? []), index]
}

export function cancelUsb() {
  if (!usbActive()) return
  ctl.cancelled = true
  ctl.paused = false
  usb.status = 'stopping'
}

/** Must be called from a click: the port picker needs the click's user gesture. */
export async function startUsbPrint(getGcode: () => Promise<Uint8Array>, name: string, baudRate: number, onStarted?: () => void) {
  if (usbActive()) return
  if (!navigator.serial) {
    Object.assign(usb, { status: 'error', message: 'USB printing is not available in this window.' })
    return
  }
  ctl = { paused: false, cancelled: false, skip: [] }
  usb.objects = []
  Object.assign(usb, { status: 'connecting', name, sent: 0, total: 0, temps: {}, message: 'Choose the printer’s USB port…', startedAt: Date.now() })

  let port: BirdySerialPort
  try {
    port = await navigator.serial.requestPort()
  } catch {
    Object.assign(usb, { status: 'idle', message: '' })
    return
  }

  try {
    usb.message = 'Connecting…'
    const text = new TextDecoder().decode(await getGcode())
    const outcome = await streamGcode(port, text, { baudRate }, ctl, {
      onStart: (total) => {
        Object.assign(usb, { status: 'printing', total, message: '' })
        onStarted?.()
      },
      onProgress: (sent, total) => {
        usb.sent = sent
        usb.total = total
      },
      onTemps: (t) => (usb.temps = { ...usb.temps, ...t }),
      onMessage: (m) => (usb.message = m),
      onObjects: (objs) => (usb.objects = objs.map((o) => ({ name: o.name, skipped: false }))),
      onSkipped: (k) => {
        const o = usb.objects[k]
        if (o) o.skipped = true
        usb.message = `Stopped printing ${o?.name ?? 'that object'}. The others carry on.`
      },
    })
    if (outcome.kind === 'done') Object.assign(usb, { status: 'done', message: 'All G-code sent. The printer finishes the last moves on its own.' })
    else if (outcome.kind === 'cancelled') Object.assign(usb, { status: 'idle', message: 'Print stopped. Heaters are off.' })
    else Object.assign(usb, { status: 'error', message: outcome.message })
    if (outcome.kind !== 'cancelled') usbFinished(name, outcome.kind === 'done', usb.message)
  } catch (err) {
    Object.assign(usb, { status: 'error', message: (err as Error).message })
  }
}
