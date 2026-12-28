// answer.mjs — what may come out of the sandbox.
//
// The code in there can change every function around it, so nobody believes its
// answer. It is taken apart and built again from plain numbers and short texts, and
// no more of them than a song can have.

/** The most of each. guest.mjs keeps to them; an answer with more is a lie. */
export const MOST = {
  notes: 10_000, // two rounds of the longest clip have 24 bars, and a very full bar has 300 notes
  controls: 50, // of one note
  text: 100, // characters: a name, a sound, a value
  digits: 15, // of each half of a fraction: more would not fit into a number
  error: 500, // characters
  answer: 10_000_000, // characters, all in all
};

const NAME = /^[a-z]\w{0,39}$/i;
const FRACTION = new RegExp(`^\\d{1,${MOST.digits}}(/[1-9]\\d{0,${MOST.digits - 1}})?$`);

const isText = (x) => typeof x === 'string' && x.length <= MOST.text;

/** As text: a time in bars ("25/8"), exact and small enough to be reckoned with. */
export const isFraction = (x) => typeof x === 'string' && FRACTION.test(x);

/** A control of a note that is passed on: a plain number or text under a plain name. */
export const isControl = (name, value) => NAME.test(name) && (Number.isFinite(value) || isText(value));

const orNull = (is) => (x) => x === null || is(x);
const isPitch = orNull(Number.isFinite);
const isSound = orNull(isText);
const isTempo = orNull((x) => Number.isFinite(x) && x > 0);
const isCount = (x) => Number.isSafeInteger(x) && x >= 0;

function rebuiltNote(note) {
  const { begin, end, voice, pitch, sound, controls } = note ?? {};
  if (!isFraction(begin) || !isFraction(end) || !isCount(voice) || !isPitch(pitch) || !isSound(sound)) return null;
  const entries = Object.entries(controls ?? {});
  if (entries.length > MOST.controls || !entries.every(([name, value]) => isControl(name, value))) return null;
  return { begin, end, voice, pitch, sound, controls: Object.fromEntries(entries) };
}

function rebuiltNotes(notes) {
  if (!Array.isArray(notes) || notes.length > MOST.notes) return null;
  const rebuilt = notes.map(rebuiltNote);
  return rebuilt.includes(null) ? null : rebuilt;
}

/** The answer of guest.mjs, or an error in its place. */
export function rebuilt(answer) {
  if (answer?.ok === true) {
    const { events, cps } = answer;
    const notes = rebuiltNotes(answer.notes);
    if (isCount(events) && isTempo(cps) && notes) return { ok: true, events, cps, notes };
  }
  return { ok: false, error: String(answer?.error ?? 'the code gave no usable result').slice(0, MOST.error) };
}
