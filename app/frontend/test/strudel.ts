// strudel.ts — the real Strudel engine in Node, for tests that need a pattern.
import { registerHooks } from 'node:module';

registerHooks({
  resolve(name, context, next) {
    const found = next(name, context);
    // This package does not say where its ES module is. Node then takes the
    // other build, which lacks a name that @strudel/core asks for.
    return name === '@kabelsalat/web'
      ? { ...found, url: found.url.replace('dist/index.js', 'dist/index.mjs'), format: 'module' }
      : found;
  },
});

const core = await import('@strudel/core');
const { transpiler } = await import('@strudel/transpiler');
await core.evalScope(core, import('@strudel/mini'), import('@strudel/tonal'));

/** Reads code the way the editor on the page does. */
export async function strudel(code: string) {
  const repl = core.repl({ defaultOutput: () => {}, getTime: () => 0, transpiler });
  const pattern = await repl.evaluate(code, false);
  if (repl.state.evalError) throw repl.state.evalError;
  return { pattern, cps: repl.scheduler.cps as number };
}
