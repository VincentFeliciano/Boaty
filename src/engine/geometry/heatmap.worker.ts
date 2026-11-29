import { overhangHeat, thicknessHeat, type HeatKind } from './heatmap'

// Works out heatmap colours off the UI thread.
self.onmessage = (e: MessageEvent<{ id: number; kind: HeatKind; positions: Float32Array; minWall: number; limit: number }>) => {
  const { id, kind, positions, minWall, limit } = e.data
  try {
    const r = kind === 'overhang' ? overhangHeat(positions, limit) : thicknessHeat(positions, minWall)
    self.postMessage({ id, result: r }, { transfer: [r.positions.buffer as ArrayBuffer, r.colors.buffer as ArrayBuffer, r.values.buffer as ArrayBuffer] })
  } catch (err) {
    self.postMessage({ id, error: (err as Error).message })
  }
}
