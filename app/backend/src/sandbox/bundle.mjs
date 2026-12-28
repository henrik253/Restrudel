// bundle.mjs — one script with guest.mjs and the whole Strudel engine. The
// sandbox has no files and no module loader, so everything must arrive as text.
//
// Built once per server start (~0.2 s) instead of being checked in: it then
// always matches the engine version installed in data_gen/.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

const GUEST = fileURLToPath(new URL('./guest.mjs', import.meta.url));
const bundles = new Map(); // dataGenDir -> script

export function engineBundle(dataGenDir) {
  if (!bundles.has(dataGenDir)) {
    const { outputFiles } = buildSync({
      entryPoints: [GUEST],
      alias: { strudel_eval: join(dataGenDir, 'strudel_eval.mjs') },
      nodePaths: [join(dataGenDir, 'node_modules')], // where guest.mjs finds the engine
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'neutral',
      mainFields: ['module', 'main'],
      target: 'es2022',
      define: { 'process.env.NODE_ENV': '"production"' }, // the engine's logger asks for it
      logLevel: 'silent', // problems are thrown, not printed
    });
    bundles.set(dataGenDir, outputFiles[0].text);
  }
  return bundles.get(dataGenDir);
}
