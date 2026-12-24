// Copies the engine WASM package (built into the frontend by
// ../scripts/build-engine-wasm.sh) next to the Worker's sources.
import { cpSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const from = fileURLToPath(new URL('../../frontend/lib/engine/pkg', import.meta.url));
const to = fileURLToPath(new URL('../src/engine-pkg', import.meta.url));
rmSync(to, { recursive: true, force: true });
cpSync(from, to, { recursive: true });
