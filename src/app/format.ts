export function fmtBytes(n: number) {
  if (!Number.isFinite(n) || n <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)))
  return `${(n / 1024 ** i).toFixed(i === 0 ? 0 : 1)} ${units[i]}`
}

export const fmtNum = (n: number, digits = 2) => (Number.isFinite(n) ? n.toFixed(digits) : '—')
export const fmtInt = (n: number) => n.toLocaleString('en-US')
export const mmToIn = (mm: number) => mm / 25.4

/**
 * Short labels for files in one folder. Files of a set often share a long start
 * ("#3DBenchy - Multi-part - Single - Cargo box …", "… - Wheel …") and a card only has room for
 * that start, so the shared part (cut at a word break) is shown as "…".
 */
export function distinctNames(names: string[]): string[] {
  if (names.length < 2) return names
  let n = names[0]!.length
  for (const s of names) {
    let k = 0
    while (k < n && k < s.length && s[k] === names[0]![k]) k++
    n = k
  }
  // Back up to a word break, and keep at least a few letters of every name.
  while (n > 0 && !/[\s_.\-]/.test(names[0]![n - 1]!)) n--
  if (n < 10 || names.some((s) => s.length - n < 4)) return names
  return names.map((s) => `…${s.slice(n)}`)
}
