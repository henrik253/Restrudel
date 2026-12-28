// validate.mjs — "does this code actually run, and what does it play?"
// The code is evaluated with the real engine in a sandbox (src/sandbox). For code
// that nobody can compare with anything there is a density gate: it catches the
// classic failure of a multi-bar string missing .slow(n), exactly like
// scripts/midi_to_strudel.py.
import { unmeasured } from '../lib/measure.mjs';
import { evaluateInSandbox } from '../sandbox/index.mjs';
import { compareNotes } from '../score/notes.mjs';

/**
 * @returns {Promise<{ok: true, events: number} | {ok: false, error: string}>}
 */
export function validateStrudel(code, { measure = unmeasured, expectedPerCycle, cycles = 4, ...options } = {}) {
  return measure('check', async (row) => {
    const played = await evaluated(code, { cycles, ...options });
    const error = played.ok ? wrongDensity(played.events / cycles, expectedPerCycle) : played.error;
    if (error) row.error = 'not_valid';
    return error ? { ok: false, error } : { ok: true, events: played.events };
  });
}

/**
 * All that the code plays in its first `bars` bars; sandbox/index.mjs says how a note
 * looks. Costs the same as validateStrudel, and is one "check" among the numbers, too.
 *
 * @returns {Promise<{ok: true, events: number, cps: number|null, notes: object[]} | {ok: false, error: string}>}
 */
export function readNotes(code, { measure = unmeasured, bars, ...options }) {
  return measure('check', async (row) => {
    const played = await evaluated(code, { cycles: bars, ...options });
    if (!played.ok) row.error = 'not_valid';
    return played;
  });
}

/**
 * Does this code run, and does it play the same song of `bars` bars as `before`? That comes
 * from readNotes, with one bar more: there the song begins again, and that has to be the same,
 * too. `difference` is what score/notes.mjs says. A song that has changed is a check that has
 * failed.
 *
 * @returns {Promise<{ok: true, events: number, difference: object} | {ok: false, error: string}>}
 */
export function checkAgainst(before, code, { measure = unmeasured, bars, ...options }) {
  return measure('check', async (row) => {
    const after = await evaluated(code, { cycles: bars + 1, ...options });
    if (!after.ok) {
      row.error = 'not_valid';
      return after;
    }
    const difference = compareNotes(before, after, { bars });
    if (!difference.same) row.error = 'notes_changed';
    return { ok: true, events: after.events, difference };
  });
}

async function evaluated(code, options) {
  try {
    return await evaluateInSandbox(code, options);
  } catch (e) {
    if (e.code === 'cancelled') throw e;
    return { ok: false, error: `the code did not evaluate: ${String(e.message).slice(0, 300)}` };
  }
}

/** What to tell the model when its code plays far too much or too little for the recording. */
function wrongDensity(perCycle, expectedPerCycle) {
  if (!(expectedPerCycle > 0)) return null;
  const ratio = perCycle / expectedPerCycle;
  if (ratio >= 0.6 && ratio <= 1.5) return null;
  return (
    `the pattern produces ${perCycle.toFixed(0)} events per cycle but the ` +
    `MIDI has ~${expectedPerCycle.toFixed(0)} per bar — timing is off by ` +
    `~${ratio.toFixed(1)}x. Remember: one mini-notation string is ONE ` +
    `cycle; multi-bar strings need .slow(n_bars).`
  );
}
