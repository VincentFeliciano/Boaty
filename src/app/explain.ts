// Adds an explainer to every setting inside an element: an ⓘ beside its name that opens a card
// saying what it does, which way to turn it and the usual value (with a button to use it). In
// Guide me mode the first sentence also shows under every setting. Works on any panel that uses
// <label class="field"> and <label class="check">, so the panels themselves need no changes;
// text comes from help.ts, else from the setting's own tooltip.
//
// While the pointer is on a setting that changes something visible, a "boaty:highlight" event
// says what (tips, raft, overhangs...) so the 3D view can light it up.

import { cleanLabel, helpFor, type Help, type HelpScope, type HelpShow } from './help'

export interface HighlightDetail {
  show: HelpShow
  /** The setting's current value, as typed. */
  value: string
}

const highlight = (d: HighlightDetail | null) => window.dispatchEvent(new CustomEvent<HighlightDetail | null>('boaty:highlight', { detail: d }))

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  e.className = cls
  if (text) e.textContent = text
  return e
}

/** The setting's name as shown: the label's own text, leaving out units and anything added here. */
function nameOf(label: HTMLElement): { name: string; unit: string; at: HTMLElement } {
  // A group of buttons names itself: <div data-help="Thickness"><span class="cap">…
  if (label.dataset.help) return { name: label.dataset.help, unit: '', at: label.querySelector<HTMLElement>('.cap') ?? label }
  const span = label.classList.contains('field') ? label.querySelector<HTMLElement>(':scope > span') : null
  const at = span ?? label
  let name = ''
  for (const n of at.childNodes) if (n.nodeType === Node.TEXT_NODE) name += n.textContent
  const unit = span?.querySelector('i')?.textContent?.trim() ?? ''
  return { name: cleanLabel(name), unit, at }
}

function cardOf(label: HTMLElement): string {
  return label.closest('.card')?.querySelector('.t')?.textContent?.trim() ?? label.closest('section')?.querySelector('h3')?.textContent?.trim() ?? ''
}

const shown = (v: number | boolean | string) => (typeof v === 'boolean' ? (v ? 'on' : 'off') : String(v))

function enhance(label: HTMLElement, scope: HelpScope) {
  // Never inside a button: the text would spill over it. Put the button in <div class="help-btn" data-help="…">.
  if (label instanceof HTMLButtonElement) return
  // The small X / Y / Z boxes have no room for text, and their tooltip only repeats the name.
  if (label.dataset.axis) return
  const { name, unit, at } = nameOf(label)
  if (!name) return
  const tip = label.getAttribute('title')?.trim() ?? ''
  const help: Help | null = helpFor(scope, cardOf(label), name) ?? (tip ? { what: tip } : null)
  if (!help) return
  // The card replaces the slow native tooltip.
  if (tip) label.removeAttribute('title')
  const control = label.dataset.help ? null : label.querySelector<HTMLInputElement | HTMLSelectElement>('input, select')
  const details = !!(help.up || help.down || help.wrong || help.rec !== undefined)

  const i = el('button', 'ex-i', 'i')
  i.type = 'button'
  i.setAttribute('aria-label', `What is ${name}?`)
  i.title = `What is ${name}?`
  i.setAttribute('aria-expanded', 'false')
  if (!details) label.classList.add('ex-short')
  at.append(i)

  const line = el('div', 'ex-line', help.what)
  const card = el('div', 'ex-card')
  if (help.up) card.append(rowOf('Turn it up', help.up))
  if (help.down) card.append(rowOf('Turn it down', help.down))
  if (help.wrong) card.append(rowOf('Watch out', help.wrong))
  if (help.rec !== undefined && control) {
    const u = unit && !/^0 =|,/.test(unit) ? ` ${unit}` : ''
    const use = el('button', 'ex-rec')
    use.type = 'button'
    const now = () => (control instanceof HTMLInputElement && control.type === 'checkbox' ? control.checked : control.value)
    const same = () => String(now()) === String(help.rec)
    const refresh = () => {
      use.disabled = same()
      use.textContent = same() ? `Using the recommended ${shown(help.rec!)}${typeof help.rec === 'boolean' ? '' : u}` : `Use recommended: ${shown(help.rec!)}${typeof help.rec === 'boolean' ? '' : u}${help.recNote ? ` (${help.recNote})` : ''}`
    }
    use.addEventListener('click', (e) => {
      e.preventDefault()
      if (control instanceof HTMLInputElement && control.type === 'checkbox') control.checked = help.rec as boolean
      else control.value = String(help.rec)
      control.dispatchEvent(new Event('input', { bubbles: true }))
      control.dispatchEvent(new Event('change', { bubbles: true }))
      refresh()
    })
    control.addEventListener('change', refresh)
    i.addEventListener('click', refresh)
    refresh()
    card.append(use)
  }
  // Reading the explanation must not toggle the checkbox or focus the field.
  for (const x of [line, card]) x.addEventListener('click', (e) => e.target !== x.querySelector('.ex-rec') && e.preventDefault())
  i.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    const open = label.classList.toggle('ex-open')
    i.setAttribute('aria-expanded', String(open))
  })
  label.append(line)
  if (card.childElementCount) label.append(card)

  if (help.show) {
    const show = help.show
    let over = false
    const on = () => {
      over = true
      highlight({ show, value: control?.value ?? '' })
    }
    const off = () => {
      over = false
      highlight(null)
    }
    label.addEventListener('pointerenter', on)
    label.addEventListener('pointerleave', () => !label.contains(document.activeElement) && off())
    label.addEventListener('focusin', on)
    label.addEventListener('focusout', () => !label.matches(':hover') && off())
    control?.addEventListener('change', () => over && highlight({ show, value: control.value }))
    control?.addEventListener('input', () => over && highlight({ show, value: control.value }))
  }
}

function rowOf(head: string, text: string): HTMLElement {
  const p = el('p', '')
  p.append(el('b', '', `${head}: `), document.createTextNode(text))
  return p
}

/** Svelte action: explains every setting inside `root`, now and as panels change. */
export function explain(root: HTMLElement, scope: () => HelpScope) {
  const done = new WeakSet<Element>()
  let queued = 0
  const scan = () => {
    queued = 0
    for (const label of root.querySelectorAll<HTMLElement>('label.field, label.check, [data-help]')) {
      if (done.has(label)) continue
      done.add(label)
      enhance(label, scope())
    }
  }
  const mo = new MutationObserver(() => {
    if (!queued) queued = requestAnimationFrame(scan)
  })
  mo.observe(root, { childList: true, subtree: true })
  scan()
  return {
    destroy() {
      mo.disconnect()
      cancelAnimationFrame(queued)
      highlight(null)
    },
  }
}
