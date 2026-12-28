// describe.mjs — the notes as text for the AI: one row of steps for every bar, on the
// same grid as the code (score/grid.mjs), with the same names for the drums.
import { drumFor } from '../codegen/sounds.mjs';
import { stepOf } from '../score/grid.mjs';

const NOTE_NAMES = ['c', 'cs', 'd', 'eb', 'e', 'f', 'fs', 'g', 'gs', 'a', 'bb', 'b'];

export function midiNoteName(n) {
  return `${NOTE_NAMES[((n % 12) + 12) % 12]}${Math.floor(n / 12) - 1}`;
}

/**
 * Quantize to the step grid.
 * @param {import('../events.mjs').NoteEvent[]} events
 * @param {{bpm: number, start: number, steps: number}} grid
 * @returns {{grids: Map<string, Map<number, string[]>>, nBars: number}} voice -> bar -> its steps
 */
export function toStepGrid(events, grid) {
  const grids = new Map();
  let nBars = 1;
  for (const e of events) {
    const step = stepOf(grid, e.onset);
    const bar = Math.floor(step / grid.steps);
    const pos = step % grid.steps;
    nBars = Math.max(nBars, bar + 1);
    const voice = e.channel === 'drums' ? 'drums' : 'pitched';
    const cell = e.channel === 'drums' ? drumFor(e.pitch) : midiNoteName(e.pitch);
    if (!grids.has(voice)) grids.set(voice, new Map());
    const bars = grids.get(voice);
    if (!bars.has(bar)) bars.set(bar, Array(grid.steps).fill('~'));
    const row = bars.get(bar);
    row[pos] = row[pos] === '~' ? cell : `${row[pos]},${cell}`;
  }
  return { grids, nBars };
}

/** What a step is, by how many of them a bar has. */
const STEP = { 12: 'thirds of a beat', 16: '16th notes', 24: 'sixths of a beat', 32: '32nd notes' };

/** Render the grids as prompt text, folding repeated bars. */
export function describeGrids(grids, nBars, { bpm, steps }) {
  const lines = [`Tempo: ${bpm} bpm; ${nBars} bar(s) of 4/4, ${steps} steps per bar.`];
  for (const [voice, bars] of grids) {
    lines.push(`\nVoice '${voice}' (steps are ${STEP[steps]}, '~' = rest):`);
    const seen = new Map();
    for (let b = 0; b < nBars; b++) {
      const row = (bars.get(b) ?? Array(steps).fill('~')).join(' ');
      if (seen.has(row)) {
        lines.push(`  bar ${b + 1}: (same as bar ${seen.get(row)})`);
      } else {
        seen.set(row, b + 1);
        lines.push(`  bar ${b + 1}: ${row}`);
      }
    }
  }
  return lines.join('\n');
}
