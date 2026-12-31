// codegen/index.mjs — pick how note events become Strudel code (roadmap A7d).
//
//   m2s+polish  (default) our own program writes the code (write.mjs), then an LLM makes it
//                nicer to read and to hear, and follows the user's guidance. When the LLM
//                cannot be reached, or its code does not play the same notes, the code from
//                before it stays.
//   m2s          our own program alone: no LLM, always the same, always there.
//   llm          the original A2 path: step-grid description -> LLM -> validate.
//
// The names are older than our program ("m2s" was a borrowed tool, MIDI-To-Strudel). Pages that
// are open, kept answers and the numbers know them, so they stay.
//
// All three write on the grid that the notes themselves ask for (score/grid.mjs), and return
// the same shape, so the job orchestrator and the frontend do not care which ran.
import { generateStrudel } from '../llm/generate.mjs';
import { readNotes } from '../llm/validate.mjs';
import { unmeasured } from '../lib/measure.mjs';
import { fitGrid, verdict } from '../score/grid.mjs';
import { twoRounds } from '../score/notes.mjs';
import { polishCode } from './polish.mjs';
import { BANK } from './sounds.mjs';
import { writeSong } from './write.mjs';

export const CODEGEN_MODES = ['m2s+polish', 'm2s', 'llm'];
export const DEFAULT_CODEGEN = 'm2s+polish';

export function normalizeMode(mode) {
  return CODEGEN_MODES.includes(mode) ? mode : DEFAULT_CODEGEN;
}

/**
 * The code that our own program writes, and what it plays (`played`, two rounds of it).
 * The code is made from the notes, so there is nothing to doubt about it. What it plays is
 * read for the clean-up, which is measured against it.
 */
async function ownCode({ events, grid, heard, config, signal, onProgress, measure }) {
  onProgress?.('writing the notes as code …');
  const song = await measure('convert', async (row) => {
    row.stopReason = heard; // where the tempo comes from, for `npm run stats`
    return writeSong(events, grid);
  });
  const played = await readNotes(song.code, { bars: twoRounds(song.bars), config, signal, measure });
  return { ...song, played };
}

/**
 * @param {object} what
 * @param {number} [what.tempoBpm] beats a minute, as the transcriber has heard them
 * @param {boolean} [what.tempoFixed] the visitor has typed them, so they stay what they are
 * @returns {Promise<{code, mode, tempoBpm, offsetSec, stepsPerBar, meta, rawCode?, describeText?, attempts?, llm?, skipped?}>}
 *   `offsetSec` is the second of the clip in which the code begins, `skipped` why there was no
 *   clean-up, for the log. For the visitor it is in `meta`
 */
export async function generateCode({
  mode, events, tempoBpm, tempoFixed = false, userPrompt, config, llm, signal, onProgress, measure = unmeasured,
}) {
  if (!events?.length) throw Object.assign(new Error('no note events to convert'), { code: 'codegen_failed' });
  const chosen = normalizeMode(mode);
  const tempo = { said: tempoBpm ?? 120, fixed: tempoFixed };
  const grid = fitGrid(events, tempo);
  const heard = verdict(grid.bpm, tempo);
  const written = {
    tempoBpm: grid.bpm,
    offsetSec: grid.start,
    stepsPerBar: grid.steps,
  };
  /** `clear`, from 0 to 1: how well the notes agree on this grid. */
  const about = { tempo: { ...tempo, heard, clear: Math.round(100 * grid.clear) / 100 } };

  if (chosen === 'llm') {
    const g = await generateStrudel({ events, grid, userPrompt, config, llm, signal, onProgress, measure });
    return {
      code: g.code,
      mode: 'llm',
      ...written,
      describeText: g.describeText,
      attempts: g.attempts,
      llm: g.llm,
      meta: { codegen: 'llm', nBars: g.nBars, ...about },
    };
  }

  const own = await ownCode({ events, grid, heard, config, signal, onProgress, measure });
  const meta = {
    codegen: 'own',
    voiceCount: own.voices.length,
    drumVoices: own.voices.filter((v) => v.isDrums).length,
    bars: own.bars,
    // How many notes the code plays in one round. null: it could not be read.
    notes: own.played.ok ? own.played.events / 2 : null,
    ...(own.voices.some((v) => v.isDrums) ? { drumBank: BANK } : {}),
    ...about,
  };

  if (chosen === 'm2s') {
    return {
      code: own.code,
      rawCode: own.code,
      mode: 'm2s',
      ...written,
      meta: { ...meta, polished: false, validated: own.played.ok },
    };
  }

  const polish = await polishCode({
    code: own.code,
    bars: own.bars,
    steps: grid.steps,
    played: own.played,
    voices: own.voices,
    userPrompt,
    config,
    llm,
    signal,
    onProgress,
    measure,
  });

  return {
    code: polish.code,
    // The code from before the clean-up — the debug analytics panel shows it next
    // to the final code so the LLM's contribution is inspectable.
    rawCode: own.code,
    // Report what actually happened, not what was asked for: a fallback to the
    // code from before must be visible rather than silently labelled "polished".
    mode: polish.polished ? 'm2s+polish' : 'm2s',
    ...written,
    llm: polish.llm,
    skipped: polish.reason,
    meta: {
      ...meta,
      requestedMode: 'm2s+polish',
      polished: polish.polished,
      cleanUp: polish.ending,
      ...(polish.note ? { polishSkipped: polish.note } : {}),
      validated: own.played.ok,
    },
  };
}
