// wav.test.ts — the level of a snippet that the browser cuts itself, and that it
// is the server's level too (cutToWav in app/backend/src/lib/audio.mjs). Which
// of the two cuts depends only on how fast the upload was, so the model must
// not be able to tell them apart.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_PEAK_DB as SERVER_DEFAULT, MAX_PEAK_DB as SERVER_MAX, MIN_PEAK_DB as SERVER_MIN,
  encodeWavPcm16,
} from '../../backend/src/lib/audio.mjs';
import { DEFAULT_PEAK_DB, encodeWavPcm16Mono, MAX_PEAK_DB, MIN_PEAK_DB } from '../src/lib/wav.ts';

const RATE = 16_000;

/** A second of a 440 Hz tone whose loudest sample is `amp`; beyond 1 is what
 *  decoding a loud mp3 gives. */
const tone = (amp: number) =>
  Float32Array.from({ length: RATE }, (_, i) => amp * Math.sin((2 * Math.PI * 440 * i) / RATE));

const samplesOf = (wav: ArrayBuffer) => new Int16Array(wav.slice(44));
const peakOf = (wav: ArrayBuffer) => samplesOf(wav).reduce((max, s) => Math.max(max, Math.abs(s)), 0);
/** What a level in dBFS is as a sample value. */
const at = (db: number) => 10 ** (db / 20) * 0x7fff;
const near = (got: number, want: number) => assert.ok(Math.abs(got - want) <= 2, `peak ${got}, wanted ${want.toFixed(0)}`);

test('a song that is too loud is turned down, its tops are not cut off', () => {
  const wav = encodeWavPcm16Mono(tone(1.4), RATE);
  near(peakOf(wav), at(-1));
  // Cut-off tops are long runs of the same highest value; a sine has none.
  const s = samplesOf(wav);
  const peak = peakOf(wav);
  let run = 0;
  let longest = 0;
  for (const v of s) {
    run = Math.abs(v) === peak ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  assert.ok(longest <= 2, `${longest} samples in a row at the top`);
});

test('a quiet song is turned up, but at most by 20 dB', () => {
  near(peakOf(encodeWavPcm16Mono(tone(0.3), RATE)), at(-1));
  near(peakOf(encodeWavPcm16Mono(tone(0.005), RATE)), 0.05 * 0x7fff);
});

test('silence stays silence, and an empty selection does not break', () => {
  assert.equal(peakOf(encodeWavPcm16Mono(tone(0), RATE)), 0);
  assert.equal(encodeWavPcm16Mono(new Float32Array(0), RATE).byteLength, 44);
});

test('the level can be chosen, inside its limits', () => {
  near(peakOf(encodeWavPcm16Mono(tone(0.8), RATE, -12)), at(-12));
  near(peakOf(encodeWavPcm16Mono(tone(0.8), RATE, -90)), at(MIN_PEAK_DB));
  near(peakOf(encodeWavPcm16Mono(tone(0.8), RATE, 6)), at(MAX_PEAK_DB));
  near(peakOf(encodeWavPcm16Mono(tone(0.8), RATE, Number.NaN)), at(DEFAULT_PEAK_DB));
});

test('browser and server make the same file out of the same samples', () => {
  assert.deepEqual([DEFAULT_PEAK_DB, MIN_PEAK_DB, MAX_PEAK_DB], [SERVER_DEFAULT, SERVER_MIN, SERVER_MAX]);
  for (const amp of [1.4, 0.8, 0.005, 0]) {
    for (const db of [undefined, -12, -90, 6]) {
      const here = Buffer.from(encodeWavPcm16Mono(tone(amp), RATE, db));
      const there = encodeWavPcm16(Buffer.from(tone(amp).buffer), RATE, db); // ffmpeg hands over bare floats
      assert.ok(here.equals(there), `different at amplitude ${amp}, level ${db}`);
    }
  }
});
