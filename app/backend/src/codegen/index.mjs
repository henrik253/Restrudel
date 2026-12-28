// codegen/index.mjs — pick how note events become Strudel code (roadmap A7d).
//
//   m2s+polish  (default) deterministic MIDI-To-Strudel, then an LLM pass for
//                readability + the user's guidance. Falls back to the code from
//                before it, if the LLM is unavailable or its code does not play
//                the same notes.
//   m2s          the tool, corrected by drums.mjs — no LLM, fully deterministic,
//                always available.
//   llm          the original A2 path: step-grid description -> LLM -> validate.
//
// All three return the same shape, so the job orchestrator and the frontend do
// not care which ran.
import { generateStrudel } from '../llm/generate.mjs';
import { generateWithM2S } from './m2s.mjs';
import { polishCode } from './polish.mjs';

export const CODEGEN_MODES = ['m2s+polish', 'm2s', 'llm'];
export const DEFAULT_CODEGEN = 'm2s+polish';

export function normalizeMode(mode) {
  return CODEGEN_MODES.includes(mode) ? mode : DEFAULT_CODEGEN;
}

/**
 * @returns {Promise<{code, mode, tempoBpm, meta, describeText?, attempts?, llm?, skipped?}>}
 *   `skipped` is why there was no clean-up, for the log. For the visitor it is in `meta`
 */
export async function generateCode({
  mode, events, tempoBpm, userPrompt, config, llm, signal, onProgress, measure,
}) {
  const chosen = normalizeMode(mode);

  if (chosen === 'llm') {
    const g = await generateStrudel({
      events, bpm: tempoBpm, userPrompt, config, llm, signal, onProgress, measure,
    });
    return {
      code: g.code,
      mode: 'llm',
      tempoBpm,
      describeText: g.describeText,
      attempts: g.attempts,
      llm: g.llm,
      meta: { codegen: 'llm', nBars: g.nBars },
    };
  }

  const tool = await generateWithM2S({ events, tempoBpm, config, signal, onProgress, measure });

  if (chosen === 'm2s') {
    return {
      code: tool.playable,
      rawCode: tool.playable,
      mode: 'm2s',
      tempoBpm: tool.tempoBpm,
      meta: { ...tool.meta, polished: false, validated: tool.validation.ok },
    };
  }

  const polish = await polishCode({
    code: tool.playable,
    bars: tool.bars,
    played: tool.validation,
    voices: tool.voices,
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
    rawCode: tool.playable,
    // Report what actually happened, not what was asked for: a fallback to the
    // code from before must be visible rather than silently labelled "polished".
    mode: polish.polished ? 'm2s+polish' : 'm2s',
    tempoBpm: tool.tempoBpm,
    llm: polish.llm,
    skipped: polish.reason,
    meta: {
      ...tool.meta,
      requestedMode: 'm2s+polish',
      polished: polish.polished,
      cleanUp: polish.ending,
      ...(polish.note ? { polishSkipped: polish.note } : {}),
      validated: tool.validation.ok,
    },
  };
}
