// notes.mjs — do two pieces of code play the same song?
//
// The AI may write the code nicer and choose other sounds. It may not change what is
// played: every note at its time, with its pitch and its length, every drum, and the
// tempo. compareNotes() takes what both codes play (readNotes in llm/validate.mjs) and
// says where they differ. Nothing here runs any code.
import { readFileSync } from 'node:fs';

/** All sounds that our page loads: name -> "synth", "soundfont" or "sample". See sounds.json. */
const SOUNDS = new Map();
for (const [kind, names] of Object.entries(JSON.parse(readFileSync(new URL('./sounds.json', import.meta.url), 'utf8')))) {
  if (kind !== 'about') for (const name of names.split(' ')) SOUNDS.set(name, kind);
}

/** The name that the page looks up: s("bd").bank("RolandTR909") plays "rolandtr909_bd". */
const fullName = (sound, bank) => `${bank ? `${bank}_` : ''}${sound ?? 'triangle'}`.toLowerCase();

/** A sound that the page does not have is not heard, and nobody gets to know it. */
export const pageHas = (sound, bank) => SOUNDS.has(fullName(sound, bank));

const BAR = 3840; // times are compared in parts of a bar: 1/3840 is half a millisecond
const QUIETEST = 0.01; // a hundredth of the usual volume: nobody hears it

const parts = (fraction) => {
  const [above, below = 1] = fraction.split('/').map(Number);
  return Math.round((BAR * above) / below);
};
const number = (x, otherwise) => (Number.isFinite(Number(x ?? NaN)) ? Number(x) : otherwise);

/** One note of readNotes, as it is heard. */
function heard({ begin, end, voice, pitch, sound, controls }) {
  const at = parts(begin);
  const length = parts(end) - at;
  const lasts = Math.round(number(controls.duration * BAR, length) * number(controls.clip, 1));
  const kind = SOUNDS.get(fullName(sound, controls.bank));
  let height = pitch;
  // Two controls of the sound move the pitch.
  if (height !== null && kind === 'synth') height += 12 * number(controls.octave, 0);
  if (height !== null && kind === 'sample' && controls.speed) height += 12 * Math.log2(Math.abs(number(controls.speed, 1)));
  return {
    at,
    voice,
    pitched: height !== null,
    what: height === null ? drumName(sound) : Math.round(height * 10) / 10, // freq(262) is a c4
    length, // as it is written
    lasts, // as it sounds: .clip(.5) halves it
    silent: silence(sound, controls, lasts),
  };
}

/** "tr909_bd", "RolandTR808_bd" and s("bd") are one drum. Which machine it comes from is a matter of the sound. */
function drumName(sound) {
  const name = String(sound ?? 'triangle').toLowerCase();
  return name.startsWith('gm_') ? name : name.slice(name.lastIndexOf('_') + 1);
}

/** Why a note is not heard, or null. */
function silence(sound, controls, lasts) {
  if (!pageHas(sound, controls.bank)) return `there is no sound "${controls.bank ? `${controls.bank}_` : ''}${sound}"`;
  const volume = ['gain', 'velocity', 'postgain'].reduce((v, name) => v * number(controls[name], 1), 1);
  if (Math.abs(volume) < QUIETEST) return 'it has no volume';
  if (lasts <= 0 || controls.speed === 0) return 'it has no length';
  return null;
}

/** Pairs every note on the left with one on the right that has the same key, each only once. */
function pairs(left, right, key) {
  const waiting = grouped(right, key);
  const taken = new Set();
  const found = [];
  const alone = [];
  const next = new Map(); // key -> how many of the waiting ones are taken
  for (const note of left) {
    const k = key(note);
    const partner = waiting.get(k)?.[next.get(k) ?? 0];
    if (!partner) alone.push(note);
    else {
      next.set(k, (next.get(k) ?? 0) + 1);
      taken.add(partner);
      found.push([note, partner]);
    }
  }
  return { found, left: alone, right: right.filter((note) => !taken.has(note)) };
}

function grouped(list, key) {
  const groups = new Map();
  for (const item of list) {
    const k = key(item);
    if (groups.has(k)) groups.get(k).push(item);
    else groups.set(k, [item]);
  }
  return groups;
}

/** Another pitch, or another drum, at the same time: the nearest ones belong together. */
function changed(left, right) {
  const key = (note) => `${note.at} ${note.pitched}`;
  const there = grouped(right, key);
  const found = [];
  const alone = [];
  for (const note of [...left].sort((a, b) => a.at - b.at || a.what - b.what || 0)) {
    const near = there.get(key(note)) ?? [];
    const partner = near.reduce((best, x) => (best && Math.abs(best.what - note.what) <= Math.abs(x.what - note.what) ? best : x), null);
    if (!partner) alone.push(note);
    else {
      near.splice(near.indexOf(partner), 1);
      found.push([note, partner]);
    }
  }
  return { found, left: alone, right: [...there.values()].flat() };
}

/** The same pitch or drum, less than a bar earlier or later. */
function moved(left, right) {
  const there = grouped(right, (note) => note.what);
  const found = [];
  const alone = [];
  const rest = [];
  for (const [what, notes] of grouped(left, (note) => note.what)) {
    const inTime = (a, b) => a.at - b.at;
    const here = notes.sort(inTime);
    const others = (there.get(what) ?? []).sort(inTime);
    there.delete(what);
    let i = 0;
    let j = 0;
    while (i < here.length && j < others.length) {
      const by = others[j].at - here[i].at;
      if (Math.abs(by) < BAR) found.push([here[i++], others[j++]]);
      else if (by > 0) alone.push(here[i++]);
      else rest.push(others[j++]);
    }
    alone.push(...here.slice(i));
    rest.push(...others.slice(j));
  }
  return { found, left: alone, right: [...rest, ...[...there.values()].flat()] };
}

/**
 * How many bars to read of a song that has so many. In the second round a voice with a bar
 * too many, or too few, is out of step. One bar more would not show it: the last bar may be
 * the same as the first.
 */
export const twoRounds = (bars) => 2 * bars;

/**
 * Every difference between two lists of heard notes, as {kind, was, is}.
 *
 * Like .release(.1), a .clip(.5) that is added only shapes the sound, so the length that is written
 * counts. But where the code before says with its own .clip how long the notes are, they have to last so long.
 */
function differences(before, after) {
  const audible = (note) => note.silent === null;
  const clipped = (note) => note.pitched && note.lasts !== note.length;
  const by = (...lengths) => (note) => `${note.at} ${note.what} ${note.pitched ? lengths.map((name) => note[name]) : ''}`;
  const equal = pairs(before.filter(audible), after.filter(audible), by('length', 'lasts'));
  const same = pairs(equal.left.filter((note) => !clipped(note)), equal.right, by('length'));
  // A note that is written twice as long and played with .clip(.5) sounds the same.
  const sounds = pairs([...same.left, ...equal.left.filter(clipped)], same.right, by('lasts'));
  const lengths = pairs(sounds.left, sounds.right, by());
  const quiet = pairs(lengths.left, after.filter((note) => !audible(note)), (n) => `${n.at} ${n.what}`);

  // A melody one step late, or one tone too high? Whatever explains it in fewer words.
  const [one, other] = [[changed, moved], [moved, changed]].map(([first, second]) => {
    const a = first(quiet.left, lengths.right);
    const b = second(a.left, a.right);
    const found = { [first.name]: a.found, [second.name]: b.found };
    return { ...found, left: b.left, right: b.right, count: a.found.length + b.found.length + b.left.length + b.right.length };
  });
  const rest = other.count < one.count ? other : one;

  return [
    ...lengths.found.map(([was, is]) => ({ kind: 'length', was, is })),
    ...quiet.found.map(([was, is]) => ({ kind: 'silent', was, is })),
    ...rest.changed.map(([was, is]) => ({ kind: 'changed', was, is })),
    ...rest.moved.map(([was, is]) => ({ kind: 'moved', was, is })),
    ...rest.left.map((was) => ({ kind: 'missing', was, is: null })),
    ...rest.right.map((is) => ({ kind: 'extra', was: null, is })),
  ];
}

const time = (difference) => Math.min(difference.was?.at ?? Infinity, difference.is?.at ?? Infinity);

/**
 * Compares what two codes play.
 *
 * @param before what the code before plays: {cps, notes} of readNotes
 * @param after  the same of the code after
 * @param {{bars: number, steps: number}} song how many bars it has. Only what is different in them is
 *   counted, and what comes after them (twoRounds) has to be the same, too. In so many `steps` of a bar
 *   the lines say where something is
 * @returns {{same: boolean, count: number, missing: number, extra: number, changed: number, moved: number,
 *            length: number, silent: number, tempo: boolean, loop: boolean, what: string|null, lines: string[]}}
 *   `count` is the number of all notes that differ; `what` says it in words ("3 notes and the
 *   tempo", null: nothing); `lines` says each one ("voice 2, bar 3, step 5: e4 became f4"),
 *   or what has happened to a whole voice
 */
export function compareNotes(before, after, { bars = Infinity, steps = 16 } = {}) {
  const [was, is] = [before, after].map(({ notes }) => notes.map(heard));
  const all = differences(was, is);
  const found = all.filter((d) => time(d) < bars * BAR);
  const loop = found.length === 0 && all.length > 0;
  const tempo = before.cps !== after.cps && !(Math.abs(before.cps - after.cps) <= before.cps / 1000);

  const lines = [];
  if (tempo) lines.push(`the tempo is ${bpm(after.cps)} instead of ${bpm(before.cps)}`);
  if (loop) lines.push(`after bar ${bars} the song does not begin again like the code before: every voice needs exactly ${bars} bars`);
  const inSong = (note) => note.at < bars * BAR;
  lines.push(...described(found, was.filter(inSong), is.filter(inSong), BAR / steps));

  const count = (kind) => found.filter((d) => d.kind === kind).length;
  const n = found.length;
  const what = [n && `${n} note${n === 1 ? '' : 's'}`, tempo && 'the tempo', loop && 'the loop'].filter(Boolean).join(' and ');
  return {
    same: !what,
    count: n,
    ...Object.fromEntries(['missing', 'extra', 'changed', 'moved', 'length', 'silent'].map((kind) => [kind, count(kind)])),
    tempo,
    loop,
    what: what || null,
    lines,
  };
}

const bpm = (cps) => (cps === null ? 'not said' : `${Math.round(cps * 24000) / 100}`);

/** The differences as text, in the order of the song. What has happened to a whole voice is one line. */
function described(found, was, is, step) {
  const size = { was: grouped(was, (n) => n.voice), is: grouped(is, (n) => n.voice) };
  const whole = [];
  const single = [];

  // Bars that stand in a row instead of one after the other are all played in one bar, or in each.
  for (const [voice, notes] of size.is) {
    const before = size.was.get(voice)?.length;
    const here = found.filter((d) => (d.is ?? d.was).voice === voice);
    const [few, many] = [before, notes.length].sort((a, b) => a - b);
    if (!before || many < 2 * few || here.length < many / 2) continue;
    whole.push(`voice ${voice}: ${notes.length} notes instead of ${before}. One text in quotes is ONE bar, however long; the bars of a voice stand in <...>`);
    found = found.filter((d) => !here.includes(d));
  }

  const groups = grouped(found, (d) => `${d.kind} ${(d.is ?? d.was).voice} ${detail(d, true, step)}`);
  for (const group of groups.values()) {
    const { kind, was: a, is: b } = group[0];
    const { voice } = b ?? a;
    const all = size[b ? 'is' : 'was'].get(voice).length;
    if (group.length > 3 && group.length === all) whole.push(`voice ${voice}: all ${all} notes ${detail(group[0], true, step)}`);
    else if (kind === 'silent' && group.length > 3) whole.push(`voice ${voice}: ${group.length} notes ${detail(group[0], true, step)}`);
    else single.push(...group);
  }
  single.sort((a, b) => time(a) - time(b));
  return [...whole, ...single.map((d) => `voice ${(d.is ?? d.was).voice}, ${place((d.was ?? d.is).at, step)}: ${name(d.was ?? d.is)} ${detail(d, false, step)}`)];
}

/** What has happened, to one note or to many. */
function detail({ kind, was, is }, many, step) {
  const are = many ? 'are' : 'is';
  if (kind === 'missing') return `${are} missing`;
  if (kind === 'extra') return `${are} too much`;
  if (kind === 'silent') return `${are} not heard: ${many ? is.silent.replace(/^it has/, 'they have') : is.silent}`;
  const steps = (length) => `${rounded(length / step)} step${length === step ? '' : 's'}`;
  if (kind === 'length') return `last${many ? '' : 's'} ${steps(is.lasts)} instead of ${steps(was.lasts)}`;
  if (kind === 'moved') {
    const by = is.at - was.at;
    return many ? `are ${steps(Math.abs(by))} too ${by > 0 ? 'late' : 'early'}` : `has moved to ${place(is.at, step)}`;
  }
  if (many && was.pitched) return `are ${tones(Math.abs(is.what - was.what))} too ${is.what > was.what ? 'high' : 'low'}`;
  return `became ${name(is)}`;
}

const rounded = (x) => Math.round(x * 100) / 100;
const place = (at, step) => `bar ${Math.floor(at / BAR) + 1}, step ${rounded((at % BAR) / step + 1)}`;
const tones = (n) => `${rounded(n)} semitone${n === 1 ? '' : 's'}`;

const NAMES = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];
/** "c#4" as the tool writes it, or the name of a drum. */
function name({ pitched, what }) {
  if (!pitched) return what;
  return Number.isInteger(what) ? `${NAMES[((what % 12) + 12) % 12]}${Math.floor(what / 12) - 1}` : `${what}`;
}

/** The first lines, and how many more there are: a model that gets 300 lines corrects none of them. */
export function listed(lines, most = 12) {
  const more = lines.length - most;
  return [...lines.slice(0, most), ...(more > 0 ? [`and ${more} more`] : [])].map((line) => `- ${line}`).join('\n');
}
