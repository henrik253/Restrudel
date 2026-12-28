// drums.mjs — makes the tool's code good enough to be heard as it is.
//
// MIDI-To-Strudel knows no drums. It writes them as notes ("c2" is a bass drum) on an
// instrument that plays tones. And every voice ends with the bar of its own last note,
// so a shorter one begins again too early. Both are repaired here, without an AI: its
// clean-up may fail, and then this is the code that the visitor gets.

/** A TR-909 has these drums. Whatever else was heard becomes the most similar one: no drum may be silent. */
const DRUMS = {
  bd: [35, 36],
  sd: [38, 40],
  rim: [31, 32, 33, 34, 37, 56, 58, 67, 68, 71, 72, 75, 76, 77, 85], // sticks, cowbell, claves, woodblocks
  cp: [28, 39],
  hh: [42, 44, 54, 69, 70, 73, 74, 82, 83], // tambourine, shaker, maracas
  oh: [46],
  lt: [41, 43, 64, 86, 87],
  mt: [45, 47, 61, 63, 66, 78, 79], // bongos and congas are toms
  ht: [48, 50, 60, 62, 65],
  cr: [49, 52, 55, 57, 84],
  rd: [51, 53, 59, 80, 81], // the triangle rings like a ride
};
const NAME = new Map(Object.entries(DRUMS).flatMap(([name, numbers]) => numbers.map((number) => [number, name])));
export const BANK = 'RolandTR909';

/** The drum for a General MIDI number. */
export const drumFor = (number) => NAME.get(number) ?? 'rim';

const TONES = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];
/** "c#4" as the tool writes it -> 61; undefined for anything else. */
function midiNumber(name) {
  const [, tone, octave] = /^([a-g]#?)(-?\d)$/.exec(name) ?? [];
  const at = TONES.indexOf(tone);
  return at < 0 ? undefined : at + 12 * (Number(octave) + 1);
}

/** Splits at white space that stands in no bracket: the bars of a voice. */
export const words = (text) => text.match(/\[(?:[^[\]]|\[[^[\]]*\])*\]|[^\s[\]]+/g) ?? [];

/** "-" -> [], "c2" -> ["c2"], "[c2,e2]" -> ["c2", "e2"]: what one step plays. */
const chord = (text) => (text === '-' ? [] : text.replace(/^\[|\]$/g, '').split(','));

/** One bar -> its steps: "[c2 - [c2,e2] -]" has four, "c2" and "[c2,e2]" have one. */
export function steps(bar) {
  const inside = bar.startsWith('[') ? words(bar.slice(1, -1)) : [bar];
  return inside.length === 1 ? [chord(bar)] : inside.map(chord);
}

const VOICE = /^\$: note\(`<\n([^`]+)>`\)\n( *)\.sound\("(\w+)"\)$/;

/** The tool's code as {head, voices: [{bars, perRow, indent, sound}]}, or null when it looks different. */
function read(code) {
  const [head, ...rest] = code.trim().split(/\n\n+(?=\$: )/);
  const voices = rest.map((text) => {
    const [, body, indent, sound] = VOICE.exec(text) ?? [];
    if (!body) return null;
    const rows = body.trimEnd().split('\n').map(words);
    const bars = rows.flat().map(steps);
    if (!bars.flat(2).every((name) => midiNumber(name) !== undefined)) return null;
    return { bars, perRow: rows[0].length, indent, sound };
  });
  return /^setcpm\(\d+\/4\)$/.test(head) && voices.length && voices.every(Boolean) ? { head, voices } : null;
}

const written = (notes) => (notes.length === 0 ? '-' : notes.length === 1 ? notes[0] : `[${notes.join(',')}]`);
/** The other way round: steps -> the text of their bar. */
export const bar = (all) => (all.length === 1 ? written(all[0]) : `[${all.map(written).join(' ')}]`);

/**
 * The tool's code with drums as drums, no note twice at once in a voice, and as many bars
 * in every voice.
 *
 * @param {string} code what the tool has written
 * @param {{isDrums: boolean}[]} voices in the order of the code (midi/index.mjs)
 * @returns {{code: string, bars: number} | null} null: this is not the form we know, and
 *   the code is better left alone
 */
export function withDrums(code, voices) {
  const song = read(code);
  if (!song || song.voices.length !== voices.length) return null;
  const count = Math.max(...song.voices.map(({ bars }) => bars.length));
  const perRow = Math.max(...song.voices.map((voice) => voice.perRow));

  const texts = song.voices.map(({ bars, indent, sound }, i) => {
    const called = voices[i].isDrums ? (note) => drumFor(midiNumber(note)) : (note) => note;
    const all = [...bars, ...Array(count - bars.length).fill([[]])].map((one) =>
      bar(one.map((notes) => [...new Set(notes.map(called))])),
    );
    const rows = [];
    for (let at = 0; at < count; at += perRow) rows.push(`${indent}${indent}${all.slice(at, at + perRow).join(' ')}`);
    const [name, ending] = voices[i].isDrums ? ['s', `.bank("${BANK}")`] : ['note', `.sound("${sound}")`];
    return `$: ${name}(\`<\n${rows.join('\n')}>\`)\n${indent}${ending}`;
  });
  return { code: [song.head, ...texts].join('\n\n'), bars: count };
}
