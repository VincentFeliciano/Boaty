// A Map split in pieces: one JavaScript Map holds at most about 16.7 million entries, and a plate of
// detailed models has more edges than that. Same answers as one Map, for whole-number keys of 0 or more.
const PIECES = 64

export class BigMap<V> {
  private maps: Map<number, V>[] = Array.from({ length: PIECES }, () => new Map<number, V>())
  get(k: number): V | undefined {
    return this.maps[k % PIECES]!.get(k)
  }
  set(k: number, v: V) {
    this.maps[k % PIECES]!.set(k, v)
    return this
  }
}
