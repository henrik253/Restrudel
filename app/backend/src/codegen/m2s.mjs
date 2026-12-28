// m2s.mjs — deterministic codegen via MIDI-To-Strudel (roadmap A7b).
//
// Runs the pinned third-party tool (vendor/MIDI-To-Strudel, GPL-3.0) as a
// subprocess: canonical events -> .mid -> Strudel code. GPL code is *invoked*,
// never imported or vendored into ours.
//
// Two behaviours of the tool shape this adapter (verified against its source
// and by running it, 2026-07-24):
//   * it prints argparse help to stdout before the result, so we read the
//     `result.txt` it writes instead of parsing stdout;
//   * `result.txt` and its `log.log` are written to the PROCESS CWD, so every
//     job runs in its own scratch directory (also keeps concurrent jobs apart).
//
// What it writes is not yet good enough to be heard: it knows no drums, and its voices
// have different lengths. drums.mjs corrects that.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { eventsToMidi } from '../midi/index.mjs';
import { unmeasured } from '../lib/measure.mjs';
import { runCommand } from '../lib/subprocess.mjs';
import { readNotes } from '../llm/validate.mjs';
import { twoRounds } from '../score/notes.mjs';
import { BANK, withDrums } from './drums.mjs';

const SCRIPT = 'Midi-to-Strudel.py';

const unavailable = (m) => Object.assign(new Error(m), { code: 'codegen_unavailable' });

/** Resolve the tool's checkout and interpreter, or explain how to get them. */
export function resolveM2SScript(config) {
  const dir = config.m2s?.dir;
  const script = dir ? join(dir, SCRIPT) : null;
  if (!script || !existsSync(script)) {
    throw unavailable(
      `MIDI-To-Strudel not found at ${script ?? '(unset)'} — run: git submodule update --init vendor/MIDI-To-Strudel`,
    );
  }
  // An absolute interpreter that does not exist fails deep inside spawn with a
  // bare ENOENT; check here so the message names the actual problem.
  if (config.pythonBin?.includes('/') && !existsSync(config.pythonBin)) {
    throw unavailable(
      `python interpreter not found at ${config.pythonBin} — set PYTHON_BIN (the tool needs the "mido" package)`,
    );
  }
  return script;
}

/** In which bar the last note begins, on the tool's grid. */
function barsOf(events, bpm, notesPerBar) {
  const last = Math.max(...events.map((e) => e.onset));
  return Math.floor(Math.round((last * bpm * notesPerBar) / 240) / notesPerBar) + 1;
}

/**
 * events -> Strudel code, deterministically.
 *
 * `code` is what the tool has written, `playable` the same with drums as drums and with
 * `bars` bars in every voice: that is the one for people. `validation` says what it plays
 * (readNotes).
 *
 * @returns {Promise<{code, playable, bars, voices, tempoBpm, meta, validation}>}
 * @throws {{code: 'codegen_unavailable'|'codegen_failed'|'cancelled'}}
 */
export async function generateWithM2S({
  events, tempoBpm, config, onProgress, signal, measure = unmeasured,
} = {}) {
  const script = resolveM2SScript(config);
  if (!events?.length) {
    throw Object.assign(new Error('no note events to convert'), { code: 'codegen_failed' });
  }

  const { buffer, tempoBpm: bpm, voices } = eventsToMidi(events, { tempoBpm });
  const dir = await mkdtemp(join(tmpdir(), 'restrudel-m2s-'));
  try {
    const midPath = join(dir, 'job.mid');
    await writeFile(midPath, buffer);

    onProgress?.('converting MIDI to Strudel …');
    await measure('convert', () => runCommand(config.pythonBin, [
      script,
      '-m', midPath,
      '-n', String(config.m2s.notesPerBar),
      '-t', String(config.m2s.tabSize),
      ...(config.m2s.guessInstrument ? ['-g'] : []),
    ], {
      cwd: dir, // result.txt + log.log land here, not in the repo
      timeoutMs: config.m2s.timeoutMs,
      signal,
    }));

    let code;
    try {
      code = (await readFile(join(dir, 'result.txt'), 'utf8')).trim();
    } catch {
      throw Object.assign(new Error('MIDI-To-Strudel produced no result.txt'), { code: 'codegen_failed' });
    }
    if (!code) {
      throw Object.assign(new Error('MIDI-To-Strudel produced empty output'), { code: 'codegen_failed' });
    }

    const corrected = withDrums(code, voices);
    const playable = corrected?.code ?? code;
    const bars = corrected?.bars ?? barsOf(events, bpm, config.m2s.notesPerBar);
    // No density check: this output is derived from the events by construction, so
    // density cannot drift. The question is only whether the code evaluates, and what
    // it plays: the clean-up is measured against two rounds of that.
    const validation = await readNotes(playable, { bars: twoRounds(bars), config, signal, measure });

    return {
      code,
      playable,
      bars,
      voices,
      tempoBpm: bpm,
      validation,
      meta: {
        codegen: 'm2s',
        notesPerBar: config.m2s.notesPerBar,
        guessInstrument: config.m2s.guessInstrument,
        voiceCount: voices.length,
        drumVoices: voices.filter((v) => v.isDrums).length,
        bars,
        // False: the tool writes in another way than we know, and its code was left alone.
        corrected: !!corrected,
        ...(corrected && voices.some((v) => v.isDrums) ? { drumBank: BANK } : {}),
      },
    };
  } catch (e) {
    if (e.code === 'cancelled' || e.code === 'codegen_failed' || e.code === 'codegen_unavailable') throw e;
    throw Object.assign(
      new Error(`MIDI-To-Strudel failed: ${String(e.message).slice(0, 300)}`),
      { code: 'codegen_failed' },
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
