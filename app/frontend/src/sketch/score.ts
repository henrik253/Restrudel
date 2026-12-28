// score.ts — what the converter sends, as a song this page can draw and follow.
// Pure: no DOM and no Strudel, so Node can test it (test/score.test.ts).
//
// One result becomes three scores, because three things must be right at once:
//   drawn    the notes on the grid of the code, at the tempo the converter
//            found. Only the picture is chosen from it: the same notes always
//            give the same picture, and it is there before Strudel has loaded.
//   played   the notes at the moments at which they really begin. The drawing
//            follows it while the recording plays, and its loop is exactly the
//            marked part.
//   written  the notes as the code says them, asked from Strudel's own pattern,
//            with their places in the code. It belongs to the code, so it is
//            made again when somebody changes the code.
import type { NoteEvent } from '../protocol.ts';
import { leading } from './lead.ts';

/**
 * start, length (hundredths of a beat), pitch, loudness (1 to 100), melody (0 or 1),
 * voice (0 melody, 1 chords, 2 bass, 3 drums), and then its places in the code:
 * which pairs of `spots`. A pitch is a MIDI number; drums are negative, see DRUMS.
 */
export type ScoreNote = number[];

/** A song of this page; the examples and write.js use the same form. */
export interface Score {
  bars: number;
  /** Beats in a bar. */
  beat: number;
  /** Beats in a minute. */
  bpm: number;
  notes: ScoreNote[];
  code: string;
  /** Places in the code: from, to, from, to … */
  spots: number[];
}

/** A note in beats, before it is known what it is to the others. */
interface Sound {
  at: number;
  long: number;
  p: number;
  /** 0 to 1. */
  loud: number;
  spots?: number[];
}

const BEATS = 4; // the converter writes one bar of four beats into every cycle
const BASS = 56; // the lowest tone of a chord counts as bass below this one

const clamp = (x: number, low: number, high: number) => Math.min(high, Math.max(low, x));

// ---------------------------------------------------------------- pitches

const LETTERS: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const SIGNS: Record<string, number> = { '#': 1, s: 1, b: -1, f: -1 };

/** "eb4" or 63 → 63. Without an octave it is the third, as in Strudel. */
export function pitchOf(note: unknown): number | null {
  if (typeof note === 'number') return Number.isFinite(note) ? note : null;
  if (typeof note !== 'string') return null;
  const m = /^([a-g])([#bsf]*)(-?\d+)?$/i.exec(note.trim());
  if (!m) return note.trim() !== '' && Number.isFinite(Number(note)) ? Number(note) : null;
  const signs = [...m[2].toLowerCase()].reduce((sum, s) => sum + SIGNS[s], 0);
  return 12 * (Number(m[3] ?? 3) + 1) + LETTERS[m[1].toLowerCase()] + signs;
}

// The drums of this page: -1 bass drum, -2 snare, -3 closed hi-hat, -4 open
// hi-hat, -5 clap, -6 rim or wood, -7 tom, -8 cymbal.
const DRUMS: Record<string, number> = {
  bd: -1,
  sd: -2,
  hh: -3,
  oh: -4,
  cp: -5,
  rim: -6,
  lt: -7,
  mt: -7,
  ht: -7,
  rd: -8,
  cr: -8,
};
const OTHER_DRUM = -6;
const GM_DRUMS: [drum: number, keys: number[]][] = [
  [-1, [35, 36]],
  [-2, [38, 40]],
  [-3, [42, 44]],
  [-4, [46]],
  [-5, [39]],
  [-6, [37]],
  [-7, [41, 43, 45, 47, 48, 50]],
  [-8, [49, 51, 52, 53, 55, 57, 59]],
];

/** Which drum a key of the General MIDI drum kit is. */
export const drumOf = (key: number): number => GM_DRUMS.find(([, keys]) => keys.includes(key))?.[0] ?? OTHER_DRUM;

// ---------------------------------------------------------------- the notes of a loop

/** Finds the melody and the bass, and writes the notes in the form of a score. */
function arrange(sounds: Sound[]): ScoreNote[] {
  const all = [...sounds].sort((a, b) => a.at - b.at || a.p - b.p);
  const chords: { p: number; y: number; q: number; of: Sound }[][] = [];
  for (const of of all) {
    if (of.p < 0) continue;
    const chord = chords.length ? chords[chords.length - 1] : null;
    // fingers never come down at once: what begins within 1/16 of a beat belongs together
    const q = chord && of.at - chord[0].q < 1 / 16 ? chord[0].q : of.at;
    const tone = { p: of.p, y: of.loud, q, of };
    if (chord && q === chord[0].q) chord.push(tone);
    else chords.push([tone]);
  }
  const melody = new Set([...leading(chords, 2)].map((tone) => tone.of));
  const bass = new Set(
    chords
      .map((chord) => chord.reduce((a, b) => (b.p < a.p ? b : a)).of)
      .filter((tone) => tone.p < BASS && !melody.has(tone)),
  );
  return all.map((n) => [
    Math.round(n.at * 100),
    Math.max(1, Math.round(n.long * 100)),
    n.p,
    clamp(Math.round(n.loud * 100), 1, 100),
    melody.has(n) ? 1 : 0,
    n.p < 0 ? 3 : melody.has(n) ? 0 : bass.has(n) ? 2 : 1,
    ...(n.spots ?? []),
  ]);
}

const fromEvent = (e: NoteEvent, beatsPerSec: number): Sound => ({
  at: e.onset * beatsPerSec,
  long: e.duration * beatsPerSec,
  p: e.channel === 'drums' ? drumOf(e.pitch) : e.pitch,
  loud: e.velocity / 127,
});

/** The notes at the moments at which they begin in the marked part of `sec` seconds. */
export function played(events: NoteEvent[], sec: number, tempoBpm: number): Score {
  const bars = Math.max(1, Math.round((sec * tempoBpm) / 60 / BEATS));
  const bpm = (bars * BEATS * 60) / sec; // a little off the real tempo, so that whole bars fill the part
  const notes = events.filter((e) => e.onset < sec).map((e) => fromEvent(e, bpm / 60));
  return { bars, beat: BEATS, bpm, notes: arrange(notes), code: '', spots: [] };
}

/**
 * The notes on the grid the code is written on: it begins `offsetSec` seconds after the part, and has so many steps
 * in a bar. Only the picture is chosen from it.
 */
export function drawn(
  events: NoteEvent[],
  tempoBpm: number,
  { offsetSec = 0, stepsPerBar = 4 * BEATS }: { offsetSec?: number; stepsPerBar?: number } = {},
): Score {
  const step = BEATS / stepsPerBar;
  const grid = (beats: number) => Math.max(0, Math.round(beats / step)) * step;
  const taken = new Map<string, Sound>(); // two hits of one drum on one place of the grid are one
  for (const e of events) {
    const n = fromEvent({ ...e, onset: e.onset - offsetSec }, tempoBpm / 60);
    const on = { ...n, at: grid(n.at), long: Math.max(step, grid(n.long)) };
    const place = `${on.at} ${on.p}`;
    if (on.loud > (taken.get(place)?.loud ?? 0)) taken.set(place, on);
  }
  const notes = [...taken.values()];
  const end = Math.max(0, ...notes.map((n) => n.at + step));
  return {
    bars: Math.max(1, Math.ceil(end / BEATS - 1e-9)),
    beat: BEATS,
    bpm: tempoBpm,
    notes: arrange(notes),
    code: '',
    spots: [],
  };
}

/** A song that is there twice: as a part of a recording, and as code that begins at its second `start`. */
interface Twice {
  start?: number;
  drawn: Pick<Score, 'bpm'>;
  heard: Pick<Score, 'bars' | 'beat' | 'bpm'>;
}

/** Which beat of the code is heard in this second of the part. Before the code begins it is less than 0. */
export const beatOf = ({ start = 0, drawn }: Twice, second: number) => ((second - start) * drawn.bpm) / 60;

/** The other way round. The part may be over earlier than the code: then it has begun again. */
export function secondOf({ start = 0, drawn, heard }: Twice, beat: number) {
  const part = (heard.bars * heard.beat * 60) / heard.bpm;
  return Math.max(0, start + (beat * 60) / drawn.bpm) % part;
}

// ---------------------------------------------------------------- the notes of the code

/** What this module needs of an event of a Strudel pattern. */
export interface Hap {
  whole?: { begin: unknown; end: unknown }; // fractions, they turn into numbers by themselves
  value: unknown;
  context?: { locations?: { start: number; end: number }[] };
  hasOnset(): boolean;
}

export interface Pattern {
  queryArc(from: number, to: number): Hap[];
}

// As many cycles of a pattern are read. A result has five or six at most; whatever
// does not repeat within these begins again after them, for the drawing.
export const LONGEST = 16;

/** What sounds, as this page understands it; null for a note without a tone (`~`, or only an effect). */
function soundOf(hap: Hap): (Omit<Sound, 'spots'> & { name: string }) | null {
  const v = (typeof hap.value === 'object' && hap.value !== null ? hap.value : { note: hap.value }) as Record<
    string,
    unknown
  >;
  const s = String(v.s ?? '').split(':')[0];
  const pitch =
    pitchOf(v.note) ??
    (typeof v.freq === 'number' && v.freq > 0 ? Math.round(69 + 12 * Math.log2(v.freq / 440)) : null);
  const kit = s === 'gm_synth_drum'; // here the notes are the keys of a drum kit: so the converter writes drums
  const p = s in DRUMS ? DRUMS[s] : pitch === null ? (s ? OTHER_DRUM : null) : kit ? drumOf(pitch) : pitch;
  if (p === null) return null;
  const begin = Number(hap.whole!.begin);
  const part = Number(v.clip ?? v.legato ?? 1);
  return {
    at: begin * BEATS,
    long: (Number(hap.whole!.end) - begin) * (Number.isFinite(part) ? part : 1) * BEATS,
    p,
    loud: clamp(Number(v.gain ?? 1) * Number(v.velocity ?? 1) || 0, 0.05, 1),
    name: String(v.note ?? s),
  };
}

/** How many cycles until everything comes again. */
function periodOf(cycles: string[]): number {
  for (let period = 1; period < LONGEST; period++) {
    if (cycles.every((c, i) => i < period || c === cycles[i - period])) return period;
  }
  return LONGEST;
}

/**
 * The notes of one round of the code. `cps`: cycles in a second. Null when the
 * pattern is silent. Every note points to the one place in the code that names
 * it, so that the page can light it up.
 */
export function written(pattern: Pattern, code: string, cps: number): Score | null {
  const cycles = Array.from({ length: LONGEST }, () => '');
  const heard: { hap: Hap; sound: NonNullable<ReturnType<typeof soundOf>> }[] = [];
  for (const hap of pattern.queryArc(0, cycles.length)) {
    if (!hap.whole || !hap.hasOnset()) continue;
    const sound = soundOf(hap);
    if (!sound) continue;
    heard.push({ hap, sound });
    const cycle = Math.floor(sound.at / BEATS + 1e-9);
    cycles[cycle] +=
      `${(sound.at - cycle * BEATS).toFixed(4)} ${sound.long.toFixed(4)} ${sound.p} ${sound.loud.toFixed(3)};`;
  }
  if (!heard.length) return null;
  const bars = periodOf(cycles);
  const round = heard.filter(({ sound }) => sound.at < bars * BEATS - 1e-6);

  // How many notes come from each place in the code: "piano" belongs to all of them, "c4" to one.
  const count = new Map<number, number>();
  const placesOf = (hap: Hap) => (hap.context?.locations ?? []).filter((l) => l.end > l.start && l.end <= code.length);
  for (const { hap } of round) for (const l of placesOf(hap)) count.set(l.start, (count.get(l.start) ?? 0) + 1);

  const chosen = round.map(({ hap, sound }) => {
    const places = placesOf(hap);
    return (
      places.find((l) => code.slice(l.start, l.end).toLowerCase() === sound.name.toLowerCase()) ??
      places.reduce<(typeof places)[0] | null>(
        (a, l) => (a && count.get(a.start)! <= count.get(l.start)! ? a : l),
        null,
      )
    );
  });
  // The places in the order of the code. One that begins inside another cannot be shown.
  const spots: number[] = [];
  const spotAt = new Map<number, number>();
  for (const l of [...new Set(chosen)].filter((l) => l !== null).sort((a, b) => a.start - b.start || a.end - b.end)) {
    if (spots.length && l.start < spots[spots.length - 1]) continue;
    spotAt.set(l.start, spots.length / 2);
    spots.push(l.start, l.end);
  }
  const notes = round.map(({ sound }, i) => {
    const spot = chosen[i] ? spotAt.get(chosen[i].start) : undefined;
    return { ...sound, spots: spot === undefined ? [] : [spot] };
  });
  return { bars, beat: BEATS, bpm: cps * 60 * BEATS, notes: arrange(notes), code, spots };
}
