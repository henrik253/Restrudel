// validate.mjs — "does the generated code actually run, at the right density?"
// The code is evaluated with the real engine in a sandbox (src/sandbox); the
// density gate catches the classic failure of a multi-bar string missing
// .slow(n), exactly like scripts/midi_to_strudel.py.
import { unmeasured } from '../lib/measure.mjs';
import { evaluateInSandbox } from '../sandbox/index.mjs';

/**
 * @returns {Promise<{ok: true, events: number} | {ok: false, error: string}>}
 */
export function validateStrudel(code, { measure = unmeasured, ...options } = {}) {
  return measure('check', async (row) => {
    const verdict = await check(code, options);
    if (!verdict.ok) row.error = 'not_valid';
    return verdict;
  });
}

async function check(code, { expectedPerCycle, config, cycles = 4, signal, timeoutMs }) {
  let result;
  try {
    result = await evaluateInSandbox(code, { cycles, config, signal, timeoutMs });
  } catch (e) {
    if (e.code === 'cancelled') throw e;
    return { ok: false, error: `the code did not evaluate: ${String(e.message).slice(0, 300)}` };
  }
  if (!result.ok) return result;

  if (expectedPerCycle > 0) {
    const perCycle = result.events / cycles;
    const ratio = perCycle / expectedPerCycle;
    if (ratio < 0.6 || ratio > 1.5) {
      return {
        ok: false,
        error:
          `the pattern produces ${perCycle.toFixed(0)} events per cycle but the ` +
          `MIDI has ~${expectedPerCycle.toFixed(0)} per bar — timing is off by ` +
          `~${ratio.toFixed(1)}x. Remember: one mini-notation string is ONE ` +
          `cycle; multi-bar strings need .slow(n_bars).`,
      };
    }
  }
  return result;
}
