// Birdy was renamed Boaty. Settings kept in the app's local storage (theme, printers, resin set-up,
// layout…) were saved under `birdy.` keys; they move to `boaty.` once, before anything reads them.
// Imported first in main.ts, so it runs before any store loads its settings.

export function renameStoredKeys(store: Storage, from = 'birdy.', to = 'boaty.') {
  const keys: string[] = []
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i)
    if (k?.startsWith(from)) keys.push(k)
  }
  for (const k of keys) {
    const nk = to + k.slice(from.length)
    const v = store.getItem(k)
    // A setting already saved under the new name wins.
    if (v !== null && store.getItem(nk) === null) store.setItem(nk, v)
    store.removeItem(k)
  }
}

try {
  renameStoredKeys(localStorage)
} catch {
  /* storage unavailable: nothing to move */
}
