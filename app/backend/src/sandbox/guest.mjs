// guest.mjs — our side INSIDE the sandbox. bundle.mjs packs it into one script
// together with the Strudel engine; worker.mjs calls evaluate().
//
// The generated code runs right next to this function and can change it, so
// answer.mjs takes every answer apart again on the outside.
import './guest_globals.mjs';
import { freqToMidi, noteToMidi } from '@strudel/core';
import { evalStrudel } from 'strudel_eval'; // = DATA_GEN_DIR/strudel_eval.mjs
import { isControl, isFraction, MOST } from './answer.mjs';

globalThis.evaluate = async (code, cycles) => {
  try {
    const { pattern, cps, cpsSource } = await evalStrudel(code, { places: false });
    const onsets = pattern.queryArc(0, cycles, { _cps: cps }).filter((hap) => hap.hasOnset());
    if (onsets.length > MOST.notes) {
      throw new Error(`the code plays ${onsets.length} notes in ${cycles} bars, and more than ${MOST.notes} cannot be checked`);
    }
    return JSON.stringify({
      ok: true,
      events: onsets.length,
      cps: cpsSource === 'song' ? cps : null, // null: the code says no tempo, so the page keeps the one it has
      notes: onsets.map(noteOf).filter(Boolean),
    });
  } catch (e) {
    return JSON.stringify({ ok: false, error: String(e?.message ?? e).slice(0, MOST.error) });
  }
};

/** One event as plain data, or null when the page cannot play it: "c4" without note(), or note("h4"). */
function noteOf({ whole, value, context }) {
  if (typeof value !== 'object' || value === null) return null;
  const { note, freq, s, ...rest } = value;
  let pitch;
  try {
    pitch = pitchOf(note, freq);
  } catch {
    return null; // the engine stops at it, too
  }
  const [sound, number] = typeof s === 'string' ? s.split(':') : []; // s('bd:3') is s("bd").n(3)
  if (number !== undefined) rest.n ??= Number(number);
  return {
    begin: exact(whole.begin),
    end: exact(whole.end),
    voice: context.voice ?? 1,
    pitch,
    sound: sound === undefined ? null : sound.slice(0, MOST.text),
    controls: Object.fromEntries(Object.entries(rest).filter(([name, v]) => isControl(name, v)).slice(0, MOST.controls)),
  };
}

/** The pitch that the sound engine takes, as a MIDI number (60 is c4); null without one. */
function pitchOf(note, freq) {
  if (freq) return freqToMidi(Number(freq));
  if (note === undefined || typeof note === 'number') return note ?? null;
  return noteToMidi(note); // throws when it is not the name of a note
}

/** "25/8". Something like .late(Math.random()) can take a hundred digits: then to a millionth of a bar. */
function exact(fraction) {
  const text = fraction.toFraction();
  return isFraction(text) ? text : `${Math.round(fraction.valueOf() * 1e6)}/1000000`;
}
