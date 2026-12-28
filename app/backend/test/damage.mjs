// damage.mjs — what an AI could do to a song: what the comparison has to find, and what it
// must not mind. For notes.test.mjs and many_songs.mjs. Not a test itself.
//
// An AI writes the same notes in any way it likes. So damage is done to the notes that a code
// plays, and they are written down anew in the plainest way: every note with its length, in
// one text for all bars. Only what is lost from the text itself (LOST) is taken from the text.
import { pageHas } from '../src/score/notes.mjs';

export const BAR = 3840; // times in parts of a bar, as in score/notes.mjs
const SIXTEENTH = BAR / 16;
const parts = (time) => {
  const [above, below = 1] = time.split('/').map(Number);
  return Math.round((BAR * above) / below);
};

/**
 * The voices of a song as lists of notes.
 * @param song {code, bars, plays}: `plays` is what hear() says about the code
 * @returns {{name: 'note'|'s', notes: {at: number, long: number, what: number|string}[], end: string}[]}
 */
export const voicesOf = ({ code, bars, plays }) =>
  code.split('\n\n').slice(1).map((text, i) => {
    const end = /\.(?:sound|bank)\("\w+"\)$/.exec(text)[0];
    const name = end.startsWith('.bank') ? 's' : 'note';
    const notes = plays.notes
      .filter(({ voice, begin }) => voice === i + 1 && parts(begin) < bars * BAR)
      .map(({ begin, end, pitch, sound, controls }) => ({
        at: parts(begin),
        long: name === 's' ? SIXTEENTH / 2 : Math.round((parts(end) - parts(begin)) * (controls.clip ?? 1)),
        what: name === 's' ? sound : pitch,
      }))
      .sort((a, b) => a.at - b.at || (a.what < b.what ? -1 : 1));
    return { name, notes, end };
  });

const TONES = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];
/** 61 -> "c#4" */
const nameOf = (pitch) => `${TONES[pitch % 12]}${Math.floor(pitch / 12) - 1}`;

/** A voice as code. What sounds at the same time, but not for the same time, stands in lines of their own. */
export function textOf({ name, notes, end }, bars, { spell = nameOf, rest = '~', inBars = false } = {}) {
  const chords = new Map();
  for (const { at, long, what } of notes) {
    const key = `${at} ${long}`;
    if (!chords.has(key)) chords.set(key, { at, till: Math.min(at + long, bars * BAR), names: [] });
    chords.get(key).names.push(typeof what === 'number' ? spell(what) : what);
  }
  const lines = [];
  for (const chord of [...chords.values()].sort((a, b) => a.at - b.at)) {
    const line = lines.find((l) => l.at(-1).till <= chord.at);
    if (line) line.push(chord);
    else lines.push([chord]);
  }
  const words = (line, from, to) => {
    const out = [];
    let now = from;
    for (const { at, till, names } of line.filter((c) => c.at >= from && c.at < to)) {
      if (at > now) out.push(`${rest}@${at - now}`);
      out.push(`${names.length > 1 ? `[${names}]` : names[0]}@${till - at}`);
      now = till;
    }
    if (now < to) out.push(`${rest}@${to - now}`);
    return out.join(' ');
  };
  const texts = lines.map((line) => {
    const tied = line.some(({ at, till }) => Math.floor(at / BAR) < Math.ceil(till / BAR) - 1);
    if (!inBars || tied) return `${name}("${words(line, 0, bars * BAR)}").slow(${bars})`;
    return `${name}("<${Array.from({ length: bars }, (_, i) => `[${words(line, i * BAR, (i + 1) * BAR)}]`).join(' ')}>")`;
  });
  return `${texts.length === 1 ? texts[0] : texts.length ? `stack(${texts.join(', ')})` : `${name}("${rest}")`}${end}`;
}

/** The code with this voice (from 1 on) written anew, after `how` has done something to it. `more` bars longer than before. */
export function change(song, voice, how, more = 0) {
  const changed = voicesOf(song)[voice - 1];
  how(changed);
  return song.code.split('\n\n').with(voice, `$: ${textOf(changed, song.bars + more)}`).join('\n\n');
}

const inBar = ({ notes }, bar) => notes.filter(({ at }) => Math.floor(at / BAR) === bar - 1);
/** Changes the first note of a bar. */
const first = (how) => (voice, bar) => how(inBar(voice, bar)[0]);
/** "1 1 0 1": something for one bar only. */
const only = (bar, bars, there, otherwise) => `<${Array.from({ length: bars }, (_, i) => (i === bar - 1 ? there : otherwise)).join(' ')}>`;

/** In one bar of one voice: how, what the comparison has to call it, and whether only notes or only drums can have it. */
export const DAMAGE = {
  'a note is gone': [(voice, bar) => { voice.notes.splice(voice.notes.indexOf(inBar(voice, bar)[0]), 1); }, { missing: 1 }],
  'a note too much': [(voice, bar) => { voice.notes.push({ at: bar * BAR - SIXTEENTH, long: SIXTEENTH, what: voice.name === 's' ? 'cp' : 108 }); }, { extra: 1 }],
  'a semitone too high': [first((note) => { note.what += 1; }), { changed: 1 }, 'note'],
  'an octave too high': [first((note) => { note.what += 12; }), { changed: 1 }, 'note'],
  'a sixteenth too late': [first((note) => { note.at += Math.min(SIXTEENTH, (BAR - (note.at % BAR)) / 2); }), { moved: 1 }],
  'half as long': [first((note) => { note.long /= 2; }), { length: 1 }, 'note'],
  'another drum': [first((note) => { note.what = note.what === 'cp' ? 'bd' : 'cp'; }), { changed: 1 }, 's'],
  'no volume': [(voice, bar, bars) => { voice.end += `.gain("${only(bar, bars, 0, 1)}")`; }, { silent: 'all' }],
  'hardly any volume': [(voice, bar, bars) => { voice.end += `.velocity("${only(bar, bars, 0.005, 1)}")`; }, { silent: 'all' }],
  'a sound that the page does not have': [(voice, bar, bars) => { voice.end += `.s("${only(bar, bars, 'gm_electric_bass', 'piano')}")`; }, { silent: 'all' }, 'note'],
  'a drum that the machine does not have': [(voice, bar, bars) => { voice.end = `.bank("${only(bar, bars, 'LinnLM2000', 'RolandTR909')}")`; }, { silent: 'all' }, 's'],
  'the bar is empty': [(voice, bar) => { const gone = inBar(voice, bar); voice.notes = voice.notes.filter((note) => !gone.includes(note)); }, { missing: 'all' }],
  'the bar is another one': [(voice, bar) => {
    const gone = inBar(voice, bar);
    voice.notes = [...voice.notes.filter((note) => !gone.includes(note)), { at: (bar - 1) * BAR, long: BAR, what: voice.name === 's' ? 'cb' : 108 }];
  }, null],
};

/** The signs in our own texts that are easily lost, one at a time: what is left of the text without them. */
export const LOST = {
  '*8': /\*\d+/g,
  '@3': /(?<=[a-z\d\]])@[\d.]+/g,
  '!2': /!\d+/g,
  '~': /~(?:@[\d.]+)?\s*/g,
  '.clip(.5)': /\.clip\(\.\d+\)/g,
  '.struct("x")': /\s*\.struct\((?:"[^"]*"|`[^`]*`)\)/g,
};
export const without = (text, sign) =>
  [...text.matchAll(LOST[sign])].map(({ 0: found, index }) => text.slice(0, index) + text.slice(index + found.length));

const FLAT = { 'c#': 'db', 'd#': 'eb', 'f#': 'gb', 'g#': 'ab', 'a#': 'bb' };
const SPELLED = [
  nameOf,
  (pitch) => nameOf(pitch).toUpperCase(),
  (pitch) => nameOf(pitch).replace(/^[a-g]#/, (tone) => FLAT[tone]),
  String, // "60" for c4
];
const SOUNDS = [
  '.s("sawtooth").lpf(800).release(.1)',
  '.sound("piano").room(.4).gain(.7)',
  '.s("supersaw").lpf(sine.range(300, 2000).slow(4)).detune(.2)',
  '.s("gm_epiano1").velocity(".8 .6").delay(.3)',
  '.s("square").attack(.01).decay(.1).sustain(.4).pan(.3)',
];
/** "bb3" -> 58 */
const pitchOf = (name) => {
  const [, tone, sign, octave] = /^([a-g])([#b]?)(\d)$/.exec(name);
  return TONES.indexOf(tone) + { '#': 1, b: -1, '': 0 }[sign] + 12 * (Number(octave) + 1);
};

/** The same song in other words: whatever an AI may do to it, at random. `random` gives 0 to 1. */
export function rewritten(song, random) {
  const pick = (all) => all[Math.floor(random() * all.length)];
  const maybe = () => random() < 0.5;
  const [tempo, ...own] = song.code.split('\n\n');

  const texts = voicesOf(song).flatMap((voice, i) => {
    const { name, notes, end } = voice;
    const banks = ['RolandTR909', 'LinnDrum', 'RolandTR707'].filter((bank) => notes.every(({ what }) => pageHas(what, bank)));
    const words = { spell: pick(SPELLED), rest: pick(['-', '~']), inBars: maybe() };
    const other = name === 's' ? `.bank("${pick(banks) ?? 'RolandTR909'}").room(.1)` : pick(SOUNDS);
    // Mostly it leaves the notes as they stand …
    if (random() < 0.6) {
      return own[i].slice(3, -end.length).trimEnd().replace(/(["`])([^"`]+)\1/g, (_, quote, text) => {
        const long = maybe() ? text : text.replace(/(?<![\]\w#])([a-z][\w#]*)\*(\d)\b/g, (_all, what, times) => `[${Array(Number(times)).fill(what).join(' ')}]`);
        const spelled = name === 's' ? long : long.replace(/\b[a-g][#b]?\d\b/g, (one) => words.spell(pitchOf(one)));
        return `${quote}${spelled.replaceAll('~', words.rest)}${quote}`;
      }) + other;
    }
    // … and sometimes not, or it parts every drum from the others, or the lowest notes from the rest.
    const low = new Map();
    for (const note of notes) low.set(note.at, Math.min(low.get(note.at) ?? Infinity, note.what));
    const lots = maybe() ? [notes]
      : name === 's' ? [...new Set(notes.map(({ what }) => what))].map((drum) => notes.filter(({ what }) => what === drum))
        : [notes.filter((note) => note.what === low.get(note.at)), notes.filter((note) => note.what !== low.get(note.at))];
    return lots.filter((lot) => lot.length).map((lot) => textOf({ name, notes: lot, end: other }, song.bars, words));
  });
  for (let i = texts.length - 1; i > 0; i--) {
    const other = Math.floor(random() * (i + 1));
    [texts[i], texts[other]] = [texts[other], texts[i]];
  }

  const [bpm] = /[\d.]+/.exec(tempo);
  const head = pick([tempo, `setcps(${bpm}/240)`, `setcpm(${bpm / 4})`]);
  return maybe() ? `${head}\n\n${texts.map((text) => `$: ${text}`).join('\n\n')}` : `${head}\n\nstack(\n  ${texts.join(',\n  ')}\n)`;
}
