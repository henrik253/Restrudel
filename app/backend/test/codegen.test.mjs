// codegen.test.mjs — mode selection and the polish stage's fallback behaviour.
//
// The load-bearing property: polish must NEVER cost the user their result. If
// the LLM is down, returns junk, or returns code that will not evaluate, the
// code of our own program has to come back instead — labelled honestly.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { CODEGEN_MODES, generateCode, normalizeMode } from '../src/codegen/index.mjs';
import { buildPolishPrompt, polishCode } from '../src/codegen/polish.mjs';
import { findDataGenDir, testConfig } from './helpers.mjs';

const dataGenDir = findDataGenDir();
const needsEngine = !dataGenDir ? 'data_gen node_modules not installed' : false;

const config = testConfig(dataGenDir ? { dataGenDir } : {});

const events = (() => {
  const out = [];
  for (let beat = 0; beat < 8; beat++) {
    const t = beat * 0.5;
    out.push({ onset: t, duration: 0.1, pitch: 36, velocity: 100, channel: 'drums' });
    out.push({ onset: t + 0.25, duration: 0.05, pitch: 42, velocity: 80, channel: 'drums' });
    out.push({ onset: t, duration: 0.4, pitch: 33 + (beat % 4), velocity: 96, channel: 'pitched', program: 38 });
  }
  return out.sort((a, b) => a.onset - b.onset);
})();

/** An LLM stub whose reply we control. */
const stubLlm = (reply) => ({
  async complete() {
    if (reply instanceof Error) throw reply;
    return { text: reply, model: 'stub', source: 'stub' };
  },
});

describe('codegen mode selection', () => {
  it('defaults unknown or missing modes to m2s+polish', () => {
    assert.equal(normalizeMode(undefined), 'm2s+polish');
    assert.equal(normalizeMode('nonsense'), 'm2s+polish');
    assert.equal(normalizeMode('llm'), 'llm');
    assert.deepEqual(CODEGEN_MODES, ['m2s+polish', 'm2s', 'llm']);
  });
});

describe('polish prompt', () => {
  it('names each voice and holds the wish', () => {
    const prompt = buildPolishPrompt({
      code: 'setcpm(120/4)\n$: s(`<bd>`)',
      voices: [
        { isDrums: true, program: 118, noteCount: 16 },
        { isDrums: false, program: 38, noteCount: 8 },
      ],
      userPrompt: 'make it darker',
    });

    assert.match(prompt, /voice 1 \(16 notes\): drums/);
    assert.match(prompt, /voice 2 \(8 notes\): pitched instrument \(GM program 38\)/);
    assert.match(prompt, /make it darker/);
    assert.ok(prompt.includes('$: s(`<bd>`)'));
  });

  it('says nothing about drums when there are none', () => {
    const prompt = buildPolishPrompt({ code: 'x', voices: [{ isDrums: false, program: 80, noteCount: 4 }] });
    assert.doesNotMatch(prompt, /drum/i);
  });
});

describe('polish never costs the user their result', { skip: needsEngine }, () => {
  const before = 'setcpm(120/4)\n\n$: note(`<c2 e2 g2 c3>`)\n  .sound("piano")';

  it('keeps the code from before when the LLM fails', async () => {
    const res = await polishCode({
      code: before, voices: [], events, config, llm: stubLlm(new Error('network down')),
    });
    assert.equal(res.polished, false);
    assert.equal(res.code, before);
    assert.match(res.reason, /LLM unavailable/);
  });

  it('keeps the code from before when the model returns no code', async () => {
    const res = await polishCode({
      code: before, voices: [], events, config, llm: stubLlm(''),
    });
    assert.equal(res.polished, false);
    assert.equal(res.code, before);
  });

  it('keeps the code from before when the polished code does not evaluate', async () => {
    const res = await polishCode({
      code: before, voices: [], events, config,
      llm: stubLlm('```js\nthis is (not( valid strudel\n```'),
    });
    assert.equal(res.polished, false);
    assert.equal(res.code, before);
    assert.match(res.reason, /did not evaluate/);
  });

  it('keeps the code from before when the polished code plays nothing', async () => {
    const res = await polishCode({
      code: before, voices: [], events, config, llm: stubLlm('```js\nsetcpm(120/4)\n```'),
    });
    assert.equal(res.polished, false);
    assert.equal(res.code, before);
    assert.match(res.reason, /plays nothing/);
  });

  it('accepts polished code that plays the same', async () => {
    const good = 'setcpm(30)\n\n$: note("[c2 e2 g2 c3]").slow(4).s("sawtooth").lpf(600)';
    const res = await polishCode({
      code: before, voices: [], events, config, llm: stubLlm('```js\n' + good + '\n```'),
    });
    assert.equal(res.polished, true);
    assert.equal(res.code, good);
    assert.equal(res.llm.source, 'stub');
  });

  it('propagates cancellation instead of silently degrading', async () => {
    const ac = new AbortController();
    ac.abort();
    await assert.rejects(
      () => polishCode({
        code: before, voices: [], events, config, signal: ac.signal,
        llm: { async complete() { throw Object.assign(new Error('cancelled'), { code: 'cancelled' }); } },
      }),
      (err) => err.code === 'cancelled',
    );
  });
});

describe('generateCode end to end', { skip: needsEngine }, () => {
  it('m2s mode returns what our own program writes, no LLM involved', async () => {
    const res = await generateCode({
      mode: 'm2s', events, tempoBpm: 120, config,
      llm: stubLlm(new Error('must not be called')),
    });
    assert.equal(res.mode, 'm2s');
    assert.equal(res.meta.polished, false);
    assert.equal(res.code, [
      'setcpm(120/4)', '',
      '$: stack(', '  s("bd*4"),', '  s("[~ hh]*4")', ').bank("RolandTR909")', '',
      '$: note("a1 bb1 b1 c2")', '  .sound("gm_synth_bass_1")',
    ].join('\n'), 'drums are drums without an AI, too');
    assert.equal(res.code, res.rawCode);
    assert.equal(res.meta.validated, true);
    assert.equal(res.meta.cleanUp, undefined);
    assert.deepEqual([res.tempoBpm, res.offsetSec, res.stepsPerBar], [120, 0, 16]);
    const { codegen, bars, voiceCount, drumVoices, drumBank } = res.meta;
    assert.deepEqual({ codegen, bars, voiceCount, drumVoices, drumBank }, { codegen: 'own', bars: 2, voiceCount: 2, drumVoices: 1, drumBank: 'RolandTR909' });
  });

  it('every way writes at the speed of the notes, and says where the song begins and what was said about it', async () => {
    // The song is a little slower than it was said, and was cut 0.1 s before a beat.
    const late = events.map((e) => ({ ...e, onset: e.onset * (120 / 117.5) + 0.1 }));
    const asked = [];
    const llm = { complete: async (system, prompt) => { asked.push(prompt); return stubLlm('no code').complete(); } };
    for (const mode of ['m2s', 'm2s+polish', 'llm']) {
      const res = await generateCode({ mode, events: late, tempoBpm: 120.3, config, llm }).catch((e) => e);
      if (mode === 'llm') assert.match(asked.at(-1), /Tempo: 117\.5 bpm; 2 bar\(s\) of 4\/4, 16 steps per bar\.[^]*bar 1: bd ~ hh ~ bd ~ hh ~/);
      else {
        assert.match(res.code, /^setcpm\(117\.5\/4\)\n/, mode);
        assert.equal(res.tempoBpm, 117.5);
        assert.ok(Math.abs(res.offsetSec - 0.1) < 0.005, `${res.offsetSec}`);
        assert.deepEqual({ ...res.meta.tempo, clear: res.meta.tempo.clear > 0.9 }, { said: 120.3, fixed: false, heard: 'corrected', clear: true });
      }
    }
  });

  it('but not at another speed than the one that the visitor has typed', async () => {
    const res = await generateCode({ mode: 'm2s', events, tempoBpm: 90, tempoFixed: true, config, llm: stubLlm('') });
    assert.match(res.code, /^setcpm\(90\/4\)\n/);
    assert.deepEqual([res.tempoBpm, res.meta.tempo.heard, res.meta.tempo.fixed], [90, 'typed', true]);
  });

  it('there is nothing to write without notes', async () => {
    await assert.rejects(generateCode({ mode: 'm2s', events: [], tempoBpm: 120, config, llm: stubLlm('') }), { code: 'codegen_failed' });
  });

  it('m2s+polish reports the real mode when polish falls back', async () => {
    const res = await generateCode({
      mode: 'm2s+polish', events, tempoBpm: 120, config,
      llm: stubLlm(new Error('LLM down')),
    });
    // Asked for polish, got the code from before it — the label must say so.
    assert.equal(res.mode, 'm2s');
    assert.equal(res.meta.requestedMode, 'm2s+polish');
    assert.equal(res.meta.polished, false);
    assert.equal(res.meta.cleanUp, 'unavailable');
    assert.match(res.skipped, /LLM unavailable: LLM down/);
    assert.equal(res.meta.polishSkipped, 'The AI could not be reached, so this is the code without its clean-up.');
    assert.ok(res.code.includes('setcpm'));
  });

  it('m2s+polish returns polished code when the LLM cooperates', async () => {
    const good = 'setcpm(120/4)\nstack(s("bd hh bd hh bd hh bd hh").bank("RolandTR909"), note("a1 a#1 b1 c2").s("sawtooth").lpf(600))';
    const res = await generateCode({
      mode: 'm2s+polish', events, tempoBpm: 120, config,
      llm: stubLlm('```js\n' + good + '\n```'),
    });
    assert.equal(res.mode, 'm2s+polish');
    assert.equal(res.meta.polished, true);
    assert.deepEqual([res.meta.cleanUp, res.meta.polishSkipped], ['same', undefined]);
    assert.equal(res.code, good);
  });
});
