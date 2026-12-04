// "Guide me": the hand-holding mode. Every setting shows what it does right under it, the
// advanced cards wait behind "More options", and each step ends with a button to the next one.
// On until the user turns it off.

const KEY = 'boaty.guide'
const MORE = 'boaty.guideMore'

export const guide = $state({
  on: localStorage.getItem(KEY) !== '0',
  /** In Guide me mode, whether the advanced cards are shown too. */
  more: localStorage.getItem(MORE) === '1',
})

document.body.classList.toggle('guide', guide.on)

export function setGuide(on: boolean) {
  guide.on = on
  localStorage.setItem(KEY, on ? '1' : '0')
  document.body.classList.toggle('guide', on)
}

export function setMore(on: boolean) {
  guide.more = on
  localStorage.setItem(MORE, on ? '1' : '0')
}

/** Whether an advanced card is on show: always outside Guide me, on request inside it. */
export const showAdvanced = () => !guide.on || guide.more
