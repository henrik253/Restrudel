// index.mjs — run generated Strudel code where it cannot reach anything.
//
// The LLM also reads the visitor's guidance, so a visitor can influence the
// code we evaluate here. Two walls stand between that code and the API keys:
//   1. it runs inside QuickJS (WebAssembly), which has no way out — worker.mjs;
//   2. that worker is a process of its own with an EMPTY environment, and Node's
//      permission flag denies it files (.env!), child processes and addons.
// An endless loop ends when the worker is killed on timeout.
import { fileURLToPath } from 'node:url';
import { runCommand } from '../lib/subprocess.mjs';
import { engineBundle } from './bundle.mjs';

const WORKER = fileURLToPath(new URL('./worker.mjs', import.meta.url));

// All the worker may read: its own folder and the installed packages.
const READABLE = ['./', '../../node_modules/'].map((dir) => fileURLToPath(new URL(dir, import.meta.url)));

// Named --experimental-permission in Node 20 and early 22 releases.
const PERMISSION_FLAG = ['--permission', '--experimental-permission']
  .find((flag) => process.allowedNodeEnvironmentFlags.has(flag));

export const SANDBOX_FLAGS = PERMISSION_FLAG
  ? [PERMISSION_FLAG, ...READABLE.map((dir) => `--allow-fs-read=${dir}*`)]
  : [];

/**
 * What the code plays in its first `cycles` bars.
 *
 * `events` counts all of it. `notes` holds what the page can play: `begin` and `end` in
 * bars, as text ("25/8"); the number of the `voice`, from 1 on; the `pitch` as a MIDI
 * number, or null; the `sound` without its bank, or null; and in `controls` every other
 * number and text that belongs to the note, under the names of the engine (`cutoff`,
 * `release`, `bank`, `n`). `cps` is the tempo that the code says, or null.
 *
 * @returns {Promise<{ok: true, events: number, cps: number|null, notes: object[]} | {ok: false, error: string}>}
 * @throws on timeout, cancellation and when the worker itself breaks
 */
export async function evaluateInSandbox(code, { cycles, config, signal, timeoutMs = config.validateTimeoutMs }) {
  const { stdout } = await runCommand(process.execPath, [...SANDBOX_FLAGS, WORKER], {
    input: JSON.stringify({ engine: engineBundle(config.dataGenDir), code, cycles }),
    timeoutMs,
    signal,
    env: {},
  });
  return JSON.parse(stdout);
}
