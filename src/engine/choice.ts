// Which engine does the heavy math now. Kept apart from the screens so workers' callers can read it.
export interface EngineChoice {
  /** 'original', 'blood', or the file name of one from the Engines folder. */
  id: string
  /** The engine file's bytes; none for the two built in. */
  core?: Uint8Array
}
let now: EngineChoice = { id: 'original' }
export const engineNow = () => now
export const useEngine = (c: EngineChoice) => {
  now = c
}
/** What a worker needs to know: whether to use the fast path, and with which engine file. */
export const engineJob = () => ({ fast: now.id !== 'original', core: now.core })
