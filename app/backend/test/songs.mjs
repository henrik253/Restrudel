// songs.mjs — three songs as the transcriber hears them, for the tests that follow a
// song through the tool and what comes after it. Not a test itself.
import { generateWithM2S } from '../src/codegen/m2s.mjs';
import { withDrums } from '../src/codegen/drums.mjs';
import { findDataGenDir, findM2SDir, findPythonBin, testConfig } from './helpers.mjs';

export const missing = findM2SDir() ? (findDataGenDir() ? false : 'data_gen node_modules not installed') : 'MIDI-To-Strudel submodule not initialized';
export const config = testConfig({
  dataGenDir: findDataGenDir() ?? '/nonexistent',
  pythonBin: findPythonBin(),
  m2s: { dir: findM2SDir() ?? '/nonexistent' },
});

/** Notes on a grid of sixteenths -> events in seconds. */
function song(bpm, write) {
  const step = 60 / bpm / 4;
  const events = [];
  const drum = (at, ...pitches) => {
    for (const pitch of pitches) events.push({ onset: at * step, duration: 0.1, pitch, velocity: 100, channel: 'drums' });
  };
  const tone = (program) => (at, long, ...pitches) => {
    for (const pitch of pitches) events.push({ onset: at * step, duration: long * step, pitch, velocity: 90, channel: 'pitched', program });
  };
  write({ drum, tone });
  return { bpm, events: events.sort((a, b) => a.onset - b.onset || a.pitch - b.pitch) };
}

/** Drums, bass and chords, 10 s at 120 bpm. The drummer has two bass drums, the bass rests at the end. */
export const band = song(120, ({ drum, tone }) => {
  for (let bar = 0; bar < 5; bar++) {
    const at = bar * 16;
    for (const i of [0, 4, 8, 12]) drum(at + i, 36);
    drum(at, 35, 49);
    for (const i of [4, 12]) drum(at + i, 38);
    for (let i = 0; i < 16; i += 2) drum(at + i, i === 14 ? 46 : 42);
    if (bar < 4) for (const i of [0, 3, 6, 10]) tone(38)(at + i, 2, 33 + bar * 2);
    tone(89)(at, 16, 57 + bar, 60 + bar, 64 + bar);
  }
});

/** A piano alone, 10 s at 72 bpm: the beginning of Beethoven's "Für Elise" (1810). */
export const piano = song(72, ({ tone }) => {
  const play = tone(0);
  [76, 75, 76, 75, 76, 71, 74, 72].forEach((pitch, i) => play(i, 1, pitch));
  [[8, 45, 69], [9, 52], [10, 57], [11, 60], [12, 64], [13, 69], [14, 40, 71], [15, 52], [16, 56], [17, 64], [18, 68], [19, 71]].forEach(
    ([at, ...pitches]) => play(at, 1, ...pitches),
  );
  [[20, 45, 72], [21, 52], [22, 57], [23, 64], [24, 76], [25, 75], [26, 76], [27, 75], [28, 76], [29, 71], [30, 74], [31, 72]].forEach(
    ([at, ...pitches]) => play(at, 1, ...pitches),
  );
  play(32, 8, 45, 69);
  play(44, 4, 45, 57, 69);
});

/** As much as fits into 10 s: 260 bpm, eleven bars, something on every sixteenth. */
export const longest = song(260, ({ drum, tone }) => {
  for (let i = 0; i < 173; i++) {
    drum(i, ...[[36, 42], [42], [38, 42], [46]][i % 4]);
    tone(38)(i, 1, 33 + (i % 7));
    tone(89)(i, 1, ...[48, 52, 55, 59].map((pitch) => pitch + (Math.floor(i / 8) % 5)));
    tone(81)(i, 1, 72 + ((i * 5) % 12));
  }
});

/** What the tool and our own correction make of it: {code, bars, voices, toolCode}. */
export async function written({ events, bpm }) {
  const tool = await generateWithM2S({ events, tempoBpm: bpm, config });
  return { ...withDrums(tool.code, tool.voices), voices: tool.voices, toolCode: tool.code };
}
