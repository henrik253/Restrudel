// write.mjs — our own program that writes the code: notes on their grid -> Strudel.
//
// No AI, no other program, no file. What is right about a note is decided here: on which step
// it begins (score/grid.mjs), how long it lasts, and which notes share a line. How a line looks
// best is known by the writer of the page (frontend/src/sketch/write.js). It has written the
// library of songs there, and finds for every bar the text that costs the reader least.
//
// Every voice plays the same number of bars, for ever: a line ends with the song, and the bars
// that repeat are only written once when that comes out even.
import { call, speller, write } from '../../../frontend/src/sketch/write.js';
import { stepOf } from '../score/grid.mjs';
import { BANK, DEFAULT_PROGRAM, drumFor, soundFor } from './sounds.mjs';

const BAR = 400; // the page's writer counts in hundredths of a beat
const WIDE = 44; // signs in a line, so that it fits on a phone

/** A length may be wrong by so many seconds, or by such a share of it. Nobody hears that, and no model listens better. */
const TREMBLE = 0.06;
const SHARE = 0.2;
/** A note half as long as it was heard is as bad as so many signs more in the text. So many lines may one instrument have. */
const WRONG = 4;
const LINES = 3;
/** Low notes and high ones are two hands. To part held notes from the others instead has to save so much of what is wrong. */
const HANDS = 6;
/** What ends so soon after a bar line that this is only a small part of it ends at the bar line. */
const OVER = 0.25;

const sum = (list, value) => list.reduce((all, x) => all + value(x), 0);
const cheapest = (list) => list.reduce((a, b) => (b.cost < a.cost ? b : a));
const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];

/** The instruments of a song, in the order in which they begin. All drums are one. */
export function voicesOf(events) {
  const voices = new Map();
  for (const event of events) {
    const isDrums = event.channel === 'drums';
    const program = isDrums ? null : (event.program ?? DEFAULT_PROGRAM);
    if (!voices.has(program)) voices.set(program, { isDrums, program, events: [] });
    voices.get(program).events.push(event);
  }
  return [...voices.values()];
}

// ---- how long the notes last. All lengths are in steps

/** What an instrument plays, every pitch only once on a step: {step, long, pitch}. */
function notesOf(events, song) {
  const seen = new Map();
  for (const { onset, duration, pitch } of events) {
    const step = stepOf(song.grid, onset);
    const note = { step, pitch, long: duration / song.second, cut: onset + duration >= song.until };
    const other = seen.get(`${step} ${pitch}`);
    if (!(other?.long >= note.long)) seen.set(`${step} ${pitch}`, note);
  }
  // How long is a note that was still there when the recording ended? As long as the others, if that is longer.
  const notes = [...seen.values()];
  const whole = notes.filter(({ cut }) => !cut).map(({ long }) => long);
  const usual = whole.length ? median(whole) : 0;
  for (const note of notes)
    note.long = Math.min(note.cut ? Math.max(note.long, usual) : note.long, song.steps - note.step);
  return notes.sort((a, b) => a.step - b.step || a.pitch - b.pitch);
}

/** One line of text can only hold one length at a time: what begins together is one chord, and the next one ends it. */
function lineOf(notes, song) {
  const chords = [];
  for (const note of notes) {
    if (chords.at(-1)?.step === note.step) chords.at(-1).notes.push(note);
    else chords.push({ step: note.step, notes: [note] });
  }
  chords.forEach((chord, i) => {
    chord.gap = (chords[i + 1]?.step ?? song.steps) - chord.step;
    chord.long = Math.min(chord.gap, median(chord.notes.map(({ long }) => long)));
  });
  // Notes in the same rhythm are played alike, and only heard a little longer or shorter. The more of them
  // there are, the surer is what they have in common: a short gap behind each of them, or none.
  for (const gap of new Set(chords.map((chord) => chord.gap))) {
    const all = chords.filter((chord) => chord.gap === gap);
    const usual = median(all.map(({ long }) => long));
    const alike = all.filter(({ long }) => Math.abs(long - usual) <= 1.5 * song.slack(usual));
    const slack = Math.max(SHARE * usual, song.slack(0) / Math.sqrt(alike.length));
    for (const chord of alike)
      Object.assign(chord, { long: usual, slack, legato: gap - usual <= Math.max(slack, SHARE * gap) });
  }
  for (const chord of chords) {
    const { legato = chord.gap - chord.long <= song.slack(chord.gap) } = chord;
    chord.slack ??= song.slack(chord.long);
    const line = song.bar * (Math.floor(chord.step / song.bar) + 1);
    const over = chord.step + chord.long - line;
    if (over > 0 && over <= OVER * chord.long) chord.long = line - chord.step;
    else if (legato) chord.long = chord.gap;
  }
  const right = ({ long }, chord) => Math.abs(long - chord.long) <= Math.max(0.5, song.slack(long));
  const off = (note, chord) => (right(note, chord) ? 0 : Math.abs(Math.log2(Math.max(0.25, note.long) / chord.long)));
  return { chords, wrong: sum(chords, (chord) => sum(chord.notes, (note) => off(note, chord))) };
}

/** Two lines instead of one, so that fewer notes are cut: the low and the high notes, or the held ones and the others. */
function parted(notes, song) {
  const way = (first, more) => {
    const halves = [notes.filter(first), notes.filter((note) => !first(note))];
    const wrong = sum(halves, (half) => lineOf(half, song).wrong);
    return { halves, wrong, cost: wrong + more };
  };
  const pitches = [...new Set(notes.map(({ pitch }) => pitch))].sort((a, b) => a - b);
  const ways = pitches.slice(1).map((pitch, i) => {
    const room = Math.min(6, pitch - pitches[i]) / 14; // of equals the one with more room between the hands
    return way((note) => note.pitch < pitch, -room);
  });
  const { chords } = lineOf(notes, song);
  const held = new Set(chords.flatMap(({ long, notes }) => notes.filter((note) => note.long > 1.5 * long)));
  if (held.size && held.size < notes.length) ways.push(way((note) => held.has(note), HANDS));
  return ways.length ? cheapest(ways) : null;
}

/** The lines of an instrument: as many as it needs for its lengths, and as few as possible. */
function tones(events, song) {
  const notes = notesOf(events, song);
  const written = (lines) => {
    const all = lines.map((line) => lineOf(line, song));
    const blocks = all.map(({ chords }) =>
      write(
        chords.map((chord) => stroke(chord, song)),
        BAR,
        song.bars,
      ),
    );
    return { blocks, cost: sum(blocks, textCost) + WRONG * sum(all, ({ wrong }) => wrong) };
  };
  const wrong = (line) => lineOf(line, song).wrong;
  let lines = [notes];
  const ways = [written(lines)];
  while (lines.length < LINES) {
    const better = lines
      .map((line, i) => ({ i, before: wrong(line), after: wrong(line) ? parted(line, song) : null }))
      .filter(({ after }) => after)
      .reduce((a, b) => (a && a.before - a.after.wrong >= b.before - b.after.wrong ? a : b), null);
    if (!better) break;
    lines = lines.toSpliced(better.i, 1, ...better.after.halves);
    ways.push(written(lines));
  }
  return cheapest(ways).blocks;
}

/** A chord as the page's writer wants it. */
function stroke({ step, long, slack, notes }, song) {
  const names = notes.map(({ pitch }) => song.name(pitch));
  return {
    from: Math.round((BAR * step) / song.bar),
    long: Math.max(1, (BAR * long) / song.bar),
    slack: (BAR * slack) / song.bar,
    text: names.length > 1 ? `[${names}]` : names[0],
    cost: 0.6 + 0.4 * names.length,
    names: names.map(() => [0]),
  };
}

// ---- drums have no length

/** These may share a line, when they never sound together. */
const KIT = [['bd'], ['sd'], ['cp'], ['rim'], ['lt', 'mt', 'ht'], ['hh', 'oh'], ['cr', 'rd']];

function drums(events, song) {
  const hits = new Map(); // drum -> its steps
  for (const { onset, pitch } of events) {
    const drum = drumFor(pitch);
    if (!hits.has(drum)) hits.set(drum, new Set());
    hits.get(drum).add(stepOf(song.grid, onset));
  }
  const line = (names) =>
    write(
      names
        .flatMap((text) => [...hits.get(text)].map((step) => ({ step, text })))
        .sort((a, b) => a.step - b.step)
        .map(({ step, text }) => ({
          from: Math.round((BAR * step) / song.bar),
          long: 1,
          slack: Infinity,
          text,
          cost: 1,
          names: [[0]],
        })),
      BAR,
      song.bars,
    );
  return KIT.flatMap((group) => {
    const names = group.filter((name) => hits.has(name));
    const each = names.map((name) => line([name]));
    const steps = names.flatMap((name) => [...hits.get(name)]);
    if (names.length < 2 || new Set(steps).size < steps.length) return each;
    const one = line(names);
    return textCost(one) < sum(each, textCost) ? [one] : each;
  });
}

// ---- text

/** What a line costs the reader: its signs, and three for being there. */
const textCost = (block) => block.cost + 3;
const plain = (pieces) => pieces.map((piece) => piece.text ?? piece).join('');
const lastLine = (text) => text.slice(text.lastIndexOf('\n') + 1).length;

/** `$: note("...").sound("...")`, or a stack of such lines with one sound for all. */
function voice(blocks, name, sound) {
  const alone = blocks.length === 1;
  const indent = alone ? 0 : 2;
  const line = ({ note, struct, clip }, after) => {
    const calls = clip < 1 ? `.clip(${String(clip).slice(1)})` : '';
    const room = calls.length + after;
    const text = plain(call(name, note, indent, struct ? 0 : 3 + room, room));
    if (!struct) return text + calls;
    return `${text}\n${' '.repeat(indent + 2)}${plain(call('.struct', struct, indent + 2, 0, 0))}${calls}`;
  };
  const text = alone
    ? `$: ${line(blocks[0], 0)}`
    : `$: stack(\n${blocks.map((block) => `  ${line(block, 1)}`).join(',\n')}\n)`;
  return text + (lastLine(text) + sound.length > WIDE ? '\n  ' : '') + sound;
}

/**
 * @param {import('../events.mjs').NoteEvent[]} events at least one
 * @param {{bpm: number, start: number, steps: number}} grid on which they stand (fitGrid)
 * @returns {{code: string, bars: number, voices: {isDrums: boolean, program: number|null, noteCount: number}[]}}
 *   one `$:` for every instrument, in the order of `voices`
 */
export function writeSong(events, grid) {
  const second = 240 / grid.bpm / grid.steps; // so long is a step
  const pitched = events.filter(({ channel }) => channel !== 'drums');
  // As many bars as notes begin in, and those through which only a long one still sounds.
  const last = Math.max(...events.map(({ onset }) => stepOf(grid, onset)));
  const end = Math.max(0, ...pitched.map(({ onset, duration }) => stepOf(grid, onset) + duration / second));
  const bars = Math.max(Math.floor(last / grid.steps) + 1, Math.floor(end / grid.steps + 0.1));
  const song = {
    grid,
    bars,
    bar: grid.steps,
    steps: bars * grid.steps,
    second,
    until: Math.max(...events.map(({ onset, duration }) => onset + duration)) - TREMBLE,
    slack: (long) => Math.max(TREMBLE / second, SHARE * long),
    name: speller(pitched.map(({ duration, pitch }) => [0, duration, pitch])),
  };
  const voices = voicesOf(events);
  const texts = voices.map(({ isDrums, program, events }) =>
    isDrums
      ? voice(drums(events, song), 's', `.bank("${BANK}")`)
      : voice(tones(events, song), 'note', `.sound("${soundFor(program)}")`),
  );
  return {
    code: [`setcpm(${grid.bpm}/4)`, ...texts].join('\n\n'),
    bars,
    voices: voices.map(({ isDrums, program, events }) => ({ isDrums, program, noteCount: events.length })),
  };
}
