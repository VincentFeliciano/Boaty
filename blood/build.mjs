// Puts geo.wasm into the app as text, so it loads the same way in the worker, the tests and the installer.
import { readFileSync, writeFileSync } from 'node:fs'
const b = readFileSync(new URL('./geo.wasm', import.meta.url)).toString('base64')
writeFileSync(new URL('../src/engine/resin/geoWasm.ts', import.meta.url), `// Made by blood/build.mjs from blood/geo.wasm (Blood 0.0.28). Do not edit.\nexport const GEO_WASM = '${b}'\n`)
