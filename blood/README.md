# The Blood engine

Boaty's heavy mesh and resin math, written in [Blood](https://github.com/anomalyco/blood) and compiled to `geo.wasm`. It is off until "Blood engine" is switched on, and gives the same results as the original code.

**The app does not need Blood.** The compiled engine is in the repo (`geo.wasm`, embedded in `src/engine/resin/geoWasm.ts`). You only need the compiler to change it.

- **Compiler:** Blood **0.0.28**. The language is pre-alpha with no backward compatibility before 1.0, so stay on this version unless a newer one is worth it.
- **Build:** `blood build --opt 3 --target wasm32-unknown-unknown --emit cdylib -o geo.wasm`, then `node build.mjs`.
- **After changing a function's inputs:** run `python3 gen.py`, and raise `API` in `api.blood` and `src/engine/resin/geo.ts`.
- **Before shipping:** `node tests/fastEngine.test.mts` must report every comparison as identical.

The `*Fast.ts` files are copies of the original steps that call the engine. The originals are the reference and the way back: a fix to one needs the same fix in the other, and the test above catches it if they drift.

Engine files put in Boaty's `Engines` folder are tried against the original (`src/engine/engineCheck.ts`) before they can be picked.

Not in Blood: filament slicing (OrcaSlicer), the shapes of trees, webs and woven posts, hollowing and drain holes, the cutting and sculpting tools, and the light copy for slow PCs. Resin layers that are hollowed, drilled, blurred or size-compensated use it only for the cutting.
