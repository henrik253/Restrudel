// damage.mjs — what an AI could do to a song: what the comparison has to find, and what it
// must not mind. For notes.test.mjs and many_songs.mjs. Not a test itself.
import { bar as barOf, steps, words } from '../src/codegen/drums.mjs';
import { pageHas } from '../src/score/notes.mjs';

/** One voice as the tool writes it: {name: 'note'|'s', bars: [steps of names], end: '.sound("piano")'}. */
function voiceOf(text) {
  const [, name, body, end] = /^\$: (\w+)\(`<\n([^`]+)>`\)([^]*)$/.exec(text);
  return { name, bars: words(body).map(steps), end };
}

/** One voice of a code (from 1 on), taken apart for a change and put together again. */
export function change(code, voice, how) {
  const parts = code.split('\n\n');
  const song = voiceOf(parts[voice]);
  how(song);
  parts[voice] = `$: ${song.name}(\`<\n${song.bars.map(barOf).join(' ')}>\`)${song.end}`;
  return parts.join('\n\n');
}

const TONES = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];
const NOTE = /^([a-g]#?)(-?\d)$/;
const numberOf = (name) => {
  const [, tone, octave] = NOTE.exec(name);
  return TONES.indexOf(tone) + 12 * octave;
};
/** "b4" and 1 -> "c5" */
const higher = (name, by) => {
  const pitch = numberOf(name) + by;
  return `${TONES[pitch % 12]}${Math.floor(pitch / 12)}`;
};

/** Changes the first note of a bar: `how` gets its name and gives back what stands there instead. */
const firstNote = (how) => (song, bar) => {
  const step = song.bars[bar - 1].find((names) => names.length);
  step[0] = how(step[0], 16 / song.bars[bar - 1].length);
};
/** "1 1 0 1": something for one bar only. */
const only = (song, bar, there, otherwise) => `<${song.bars.map((_, i) => (i === bar - 1 ? there : otherwise)).join(' ')}>`;

/** In one bar of one voice: how, what the comparison has to call it, and whether only notes or only drums can have it. */
export const DAMAGE = {
  'a note is gone': [(song, bar) => { song.bars[bar - 1].find((names) => names.length).shift(); }, { missing: 1 }],
  'a note too much': [(song, bar) => { song.bars[bar - 1].at(-1).push(song.name === 's' ? 'cp' : 'c8'); }, { extra: 1 }],
  'a semitone too high': [firstNote((name) => higher(name, 1)), { changed: 1 }, 'note'],
  'an octave too high': [firstNote((name) => higher(name, 12)), { changed: 1 }, 'note'],
  'a sixteenth too late': [firstNote((name, long) => (long > 1 ? `[- ${name}@${long - 1}]` : `[- ${name}]`)), { moved: 1 }],
  'half as long': [firstNote((name) => `[${name} -]`), { length: 1 }, 'note'],
  'another drum': [firstNote((name) => (name === 'cp' ? 'bd' : 'cp')), { changed: 1 }, 's'],
  'no volume': [(song, bar) => { song.end += `.gain("${only(song, bar, 0, 1)}")`; }, { silent: 'all' }],
  'hardly any volume': [(song, bar) => { song.end += `.velocity("${only(song, bar, 0.005, 1)}")`; }, { silent: 'all' }],
  'a sound that the page does not have': [(song, bar) => { song.end += `.s("${only(song, bar, 'gm_electric_bass', 'piano')}")`; }, { silent: 'all' }, 'note'],
  'a drum that the machine does not have': [(song, bar) => { song.end = `.bank("${only(song, bar, 'LinnLM2000', 'RolandTR909')}")`; }, { silent: 'all' }, 's'],
  'the bar is empty': [(song, bar) => { song.bars[bar - 1] = [[]]; }, { missing: 'all' }],
  'the bar is another one': [(song, bar) => { song.bars[bar - 1] = [[song.name === 's' ? 'cb' : 'c8']]; }, null],
};

const FLAT = { 'c#': 'db', 'd#': 'eb', 'f#': 'gb', 'g#': 'ab', 'a#': 'bb' };
const SPELLED = [
  (name) => name,
  (name) => name.toUpperCase(),
  (name) => name.replace(/^[a-g]#/, (tone) => FLAT[tone]),
  (name) => String(numberOf(name) + 12), // "60" for c4
];
const SOUNDS = [
  '.s("sawtooth").lpf(800).release(.1)',
  '.sound("piano").room(.4).gain(.7)',
  '.s("supersaw").lpf(sine.range(300, 2000).slow(4)).detune(.2)',
  '.s("gm_epiano1").velocity(".8 .6").delay(.3)',
  '.s("square").attack(.01).decay(.1).sustain(.4).pan(.3)',
];

/** The same song in other words: whatever an AI may do to it, at random. `random` gives 0 to 1. */
export function rewritten(code, random) {
  const pick = (all) => all[Math.floor(random() * all.length)];
  const maybe = () => random() < 0.5;
  const [tempo, ...parts] = code.split('\n\n');

  const voices = parts.map(voiceOf).flatMap(({ name, bars, end }) => {
    if (maybe()) return { name, bars, end };
    // Every drum in a voice of its own, the lowest note of a chord in another one than the rest.
    const lots = name === 's'
      ? [...new Set(bars.flat(2))].map((drum) => (names) => names.filter((one) => one === drum))
      : [(names) => names.slice(0, 1), (names) => names.slice(1)];
    return lots.map((some) => ({ name, bars: bars.map((bar) => bar.map(some)), end })).filter((v) => v.bars.flat(2).length);
  });

  const texts = voices.map(({ name, bars, end }) => {
    const rest = pick(['-', '~']);
    const spelled = name === 's' ? (one) => one : pick(SPELLED);
    const step = (names) => {
      const all = names.map((one) => (name === 's' || NOTE.test(one) ? spelled(one) : one));
      return all.length === 0 ? rest : all.length === 1 ? all[0] : `[${all.join(',')}]`;
    };
    const short = maybe();
    const bar = (all) => {
      const written = all.map(step);
      if (written.length === 1) return written[0];
      if (!short) return `[${written.join(' ')}]`;
      // "c2 c2 - - -" -> "c2!2 -@3"
      const runs = [];
      for (const one of written) {
        if (runs.at(-1)?.one === one) runs.at(-1).times++;
        else runs.push({ one, times: 1 });
      }
      return `[${runs.map(({ one, times }) => (times === 1 ? one : `${one}${one === rest ? '@' : '!'}${times}`)).join(' ')}]`;
    };
    const all = bars.map(bar);
    const pattern = maybe() ? `"<${all.join(' ')}>")` : `"${all.join(' ')}").slow(${all.length})`;
    const banks = ['RolandTR909', 'LinnDrum', 'RolandTR707'].filter((bank) => bars.flat(2).every((drum) => pageHas(drum, bank)));
    const other = end.replace(/\.sound\("\w+"\)/, () => pick(SOUNDS)).replace(/\.bank\("\w+"\)/, () => `.bank("${pick(banks) ?? 'RolandTR909'}").room(.1)`);
    return `${name}(${pattern}${other}`;
  });
  for (let i = texts.length - 1; i > 0; i--) {
    const other = Math.floor(random() * (i + 1));
    [texts[i], texts[other]] = [texts[other], texts[i]];
  }

  const [bpm] = /\d+/.exec(tempo);
  const head = pick([tempo, `setcps(${bpm}/240)`, `setcpm(${bpm / 4})`]);
  return maybe() ? `${head}\n\n${texts.map((text) => `$: ${text}`).join('\n\n')}` : `${head}\n\nstack(\n  ${texts.join(',\n  ')}\n)`;
}
