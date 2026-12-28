// polish.mjs — the clean-up: an AI makes the converted code nicer to read and to hear.
//
// It may change how the song looks and what it sounds like. It may not change the song.
// So a program compares what both codes play, note for note (score/notes.mjs):
//   the same      -> the visitor gets the nicer code
//   not the same  -> the AI gets the list of differences, and one more try
//   still not     -> the visitor gets the code from before, and is told so
// This never fails a job: the code from before the clean-up is always good.
import { failedAtOnce, pause } from '../llm/client.mjs';
import { extractCode } from '../llm/generate.mjs';
import { corpusPriors } from '../llm/prompts.mjs';
import { checkAgainst, readNotes } from '../llm/validate.mjs';
import { ERR } from '../protocol.mjs';
import { listed, twoRounds } from '../score/notes.mjs';

/** The most that one clean-up may ask: once, and once more to correct it. */
const CALLS = 2;

/** Twice the code: it comes back whole, with the sounds that are new in it. A token is about one and a half characters. */
const roomFor = (code) => Math.max(2000, Math.ceil(1.5 * code.length));

const SYSTEM = `You clean up auto-generated Strudel live-coding code.

The code was produced mechanically from a recording. What it plays is right. Your job is
how it reads and how it sounds.

ABSOLUTE RULES. A program compares both codes note for note, and throws yours away if they
do not play the same:
- Every note keeps its pitch, its time and its length. Every drum stays the same drum.
- No note, bar or voice is added or left out. A rest ("~" or "-") stays a rest.
- setcpm(...) stays exactly as it is.
- One mini-notation string is ONE cycle, and one cycle is one bar. "<[bar 1] [bar 2]>" plays
  one bar after the other: keep it, or write "[bar 1] [bar 2]" with .slow(number of bars).
- In "<...>", "[bar]!2" is the same bar twice, and "[...]@2" one text for two bars, for a note
  that sounds over the bar line. "c4@3" is a note of three steps. "a4 [~ b4]" divides a step.
- .clip(.5) halves the length of every note, .struct("x ~ x") says when the chords play: they
  belong to the notes, so they stay.
- Every voice keeps its number of bars, with the empty ones at its end.
- Only sounds that Strudel has. A name that does not exist is silent.

WHAT TO DO:
- Give pitched voices a fitting sound: .s("sawtooth")/.s("square")/.s("supersaw")
  with .lpf(...), .release(...), optionally .room()/.delay(). Replace the
  guessed .sound("...") when a synth fits the material better.
- Drums are written as s("...").bank("..."). Keep the names of the drums. You may choose
  another bank if the user asks for it.
- "$:" begins a voice, and stack(a, b) holds the lines of one. Either form is fine — do not
  restructure for its own sake.
- Improve readability: sensible line breaks and indentation.
- Output ONLY one JavaScript code block. No explanation.`;

export function buildPolishPrompt({ code, voices, userPrompt }) {
  const voiceLines = voices
    .map(({ isDrums, program, noteCount }, i) => `  ${i + 1}. voice ${i + 1} (${noteCount} notes): ${isDrums ? 'drums' : `pitched instrument (GM program ${program})`}`)
    .join('\n');

  let prompt = `Here is auto-generated Strudel code:\n\n\`\`\`js\n${code}\n\`\`\`\n\n`;
  if (voiceLines) prompt += `The voices, in the order they appear:\n${voiceLines}\n\n`;
  prompt += 'Clean it up following your rules. Output only the code block.';
  if (userPrompt?.trim()) {
    prompt +=
      `\n\nUser guidance (sound design and style only — never timing or pitch):\n${userPrompt.trim()}`;
  }
  return prompt;
}

/** The second question: the first one again, the answer to it, and what is wrong with that. */
const buildRepairPrompt = (prompt, answer, wrong) => `${prompt}

Your answer was:

\`\`\`js
${answer}
\`\`\`

It was rejected. ${wrong}

Correct only these places, and leave the rest of your answer as it is. Output only the code block.`;

/** How a clean-up can end, and what the visitor reads when it was for nothing. */
const ENDINGS = {
  same: null,
  repaired: null,
  notes_changed: ({ what }) => `The AI’s clean-up changed ${what}, so this is the code without it.`,
  not_valid: () => 'After the AI’s clean-up the code did not run any more, so this is the code without it.',
  cut_off: () => 'The AI’s clean-up broke off in the middle, so this is the code without it.',
  refused: () => 'The AI did not want to clean up this code, so this is the code without it.',
  unavailable: () => 'The AI could not be reached, so this is the code without its clean-up.',
};

/**
 * Clean up a code. Never throws except when it is cancelled.
 *
 * @param {object} what
 * @param {string} what.code the code from before, good enough to be heard as it is
 * @param {number} what.bars how many bars it has
 * @param {number} [what.steps] how many steps the bars have, to say where something is wrong
 * @param {object} [what.played] what it plays in two rounds (readNotes). Without it, it is read here
 * @returns {Promise<{code: string, polished: boolean, ending: string, note?: string, reason?: string, llm?: object}>}
 *   `ending` is one word (ENDINGS). When the clean-up was for nothing, `note` says so to the
 *   visitor, and `reason` to the log
 */
export async function polishCode({
  code, voices = [], bars = 4, steps = 16, played, userPrompt, config, llm, signal, onProgress, measure,
}) {
  const system = SYSTEM + corpusPriors(config.repoRoot);
  const question = buildPolishPrompt({ code, voices, userPrompt });
  const check = { config, signal, measure };
  let model;
  const without = (ending, reason, found) => ({
    code, polished: false, ending, note: ENDINGS[ending](found ?? {}), reason, ...(model ? { llm: model } : {}),
  });

  let before = played?.ok ? played : null;
  let prompt = question;
  let corrected = false;
  let bad; // why the last answer cannot be used
  onProgress?.('polishing the code …');
  for (let call = 1; call <= CALLS; call += 1) {
    const startedAt = Date.now();
    let answer;
    try {
      answer = await llm.complete(system, prompt, { signal, maxTokens: roomFor(code) });
    } catch (e) {
      if (e.code === ERR.CANCELLED || signal?.aborted) throw Object.assign(e, { code: ERR.CANCELLED });
      if (call < CALLS && failedAtOnce(e, startedAt)) {
        await pause(config.llm.pauseMs, signal);
        continue; // the same question again. There is no call left to correct the answer then
      }
      return without('unavailable', `LLM unavailable: ${String(e.message).slice(0, 200)}`);
    }
    const { text, stopReason, source } = answer;
    model = { model: answer.model, source };
    if (stopReason === 'refusal') return without('refused', 'the model refused');
    if (stopReason === 'max_tokens') return without('cut_off', 'the answer was cut off at the limit of tokens');

    const polished = extractCode(text);
    if (!polished) bad = without('not_valid', 'the model returned no code block');
    else {
      // The code from before always runs. If it could not be read, this computer had too
      // much to do, and has had time since then.
      before ??= await readNotes(code, { ...check, bars: twoRounds(bars) });
      if (!before.ok) return without('not_valid', `the code before the clean-up could not be read: ${before.error}`);
      const after = await checkAgainst(before, polished, { ...check, bars, steps });
      if (after.ok && after.difference.same) {
        return { code: polished, polished: true, ending: corrected ? 'repaired' : 'same', llm: model };
      }
      if (!after.ok) bad = without('not_valid', `polished code did not evaluate: ${after.error}`);
      else {
        const { difference: found } = after;
        bad = without('notes_changed', after.events ? `the clean-up changed ${found.what}` : 'polished code plays nothing', found);
      }
      prompt = buildRepairPrompt(question, polished, after.ok
        ? `It does not play the same (voices, bars and steps are counted from 1, a bar has ${steps} steps):\n${listed(after.difference.lines)}`
        : `It does not run: ${after.error}`);
      corrected = true;
      if (call < CALLS) onProgress?.('correcting the clean-up …');
    }
  }
  return bad;
}
