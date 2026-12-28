// polish.test.mjs — the clean-up and an AI that does not keep to the notes.
//
// What it may cost: two calls. What the visitor gets: the nicer code when it plays the
// same, and otherwise the code from before. Everything goes through a whole conversion.
import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';

import { generateCode } from '../src/codegen/index.mjs';
import { createLlmClient, measuredLlm } from '../src/llm/client.mjs';
import { measurer } from '../src/lib/measure.mjs';
import { report } from '../src/stats.mjs';
import { band, config as base, missing, written } from './songs.mjs';

const config = { ...base, llm: { ...base.llm, pauseMs: 20 } };
const fence = (code) => `\`\`\`js\n${code}\n\`\`\``;
const PRICED = { model: 'claude-haiku-5-5', ran: 'claude-haiku-5-5', source: 'sdk', usage: { input_tokens: 10_000, output_tokens: 2000 }, stopReason: 'end_turn' };
const failure = (more) => Object.assign(new Error('no'), more);

describe('a clean-up', { skip: missing }, () => {
  let code;
  let nicer;
  let wrong; // one note of the bass is another one, and one bass drum is gone
  before(async () => {
    ({ code } = written(band));
    nicer = code.replace('.sound("gm_synth_bass_1")', '.s("sawtooth").lpf(600)').replace('.sound("gm_pad_warm")', '.s("supersaw").room(.4)');
    wrong = nicer.replace('a1', 'a2').replace('"bd*4"', '"<bd*4!4 [bd bd bd ~]>"');
    assert.ok(/a2/.test(wrong) && /bd bd bd ~/.test(wrong));
  });

  /** A conversion with an AI that gives these answers, one after the other. */
  async function convert(answers, { signal, prompt } = {}) {
    const asked = [];
    const llm = {
      async complete(system, question, options) {
        asked.push({ system, question, ...options });
        const answer = answers[asked.length - 1];
        if (answer === undefined) throw new Error('asked too often');
        if (answer instanceof Error) throw answer;
        if (typeof answer === 'function') return answer(options);
        return { ...PRICED, ...(typeof answer === 'string' ? { text: fence(answer) } : answer) };
      },
    };
    const rows = [];
    const messages = [];
    const write = ({ startedAt, stopReason = null, usd = null, error = null, ...row }) => rows.push({
      ...row, id: rows.length + 1, job: 'j', revision: 1, started_at: startedAt, stop_reason: stopReason, usd_estimate: usd,
      error: error && signal?.aborted ? 'cancelled' : error, // as jobs.mjs does it
    });
    const measure = measurer(write);
    const result = await generateCode({
      mode: 'm2s+polish', events: band.events, tempoBpm: band.bpm, userPrompt: prompt, config, signal, measure,
      llm: measuredLlm(llm, measure), onProgress: (message) => messages.push(message),
    }).catch((error) => ({ error }));
    const usd = rows.reduce((sum, r) => sum + r.usd_estimate, 0);
    if (result.error) write({ step: 'conversion', startedAt: Date.now(), ms: 1, error: result.error.code });
    const [, counted] = /clean-up +times\n(\w+) +1\n/.exec(`${report(rows, 7)}\n`) ?? [];
    return { result, asked, rows, messages, counted, usd };
  }
  const steps = (rows) => rows.map((r) => (r.error ? `${r.step}: ${r.error}` : r.step)).join(', ');
  const ONE = 0.002; // what one of these calls costs

  /** The visitor has the code from before, a sentence about it, and the numbers know why. */
  function assertWithout({ result, counted }, ending, note) {
    assert.equal(result.code, code);
    assert.deepEqual([result.mode, result.meta.polished, result.meta.cleanUp, counted], ['m2s', false, ending, ending]);
    assert.match(result.meta.polishSkipped, note);
    assert.match(result.meta.polishSkipped, /^[A-Z].*[^.]\.$/);
    assert.ok(result.skipped, 'the log says more');
  }

  it('that plays the same is what the visitor gets, after one call', async () => {
    const { result, asked, rows, counted, usd } = await convert([nicer], { prompt: 'warm and dark' });
    assert.equal(result.code, nicer);
    assert.equal(result.rawCode, code);
    assert.deepEqual([result.mode, result.meta.polished, result.meta.cleanUp, counted], ['m2s+polish', true, 'same', 'same']);
    assert.equal(result.meta.polishSkipped, undefined);
    assert.equal(steps(rows), 'convert, check, llm, check');
    assert.equal(asked.length, 1);
    assert.equal(usd, ONE);
    assert.ok(asked[0].question.includes(code) && asked[0].question.includes('warm and dark'));
    assert.match(asked[0].question, /1\. voice 1 \(16 notes\): pitched instrument \(GM program 38\)\n {2}2\. voice 2 \(\d+ notes\): drums\n/);
    assert.ok(asked[0].maxTokens >= 1.5 * code.length && asked[0].maxTokens >= 2000);
  });

  it('that changes notes is corrected once, with a list of them', async () => {
    const { result, asked, rows, messages, counted, usd } = await convert([wrong, nicer]);
    assert.equal(result.code, nicer);
    assert.deepEqual([result.mode, result.meta.cleanUp, counted], ['m2s+polish', 'repaired', 'repaired']);
    assert.equal(steps(rows), 'convert, check, llm, check: notes_changed, llm, check');
    assert.equal(usd, 2 * ONE);
    const { question } = asked[1];
    assert.ok(question.startsWith(asked[0].question), 'the whole question again');
    assert.ok(question.includes(fence(wrong)), 'its own answer');
    assert.match(question, /- voice 1, bar 1, step 1: a1 became a2\n- voice 2, bar 5, step 13: bd is missing\n/);
    assert.deepEqual(messages.slice(-2), ['polishing the code …', 'correcting the clean-up …']);
  });

  it('that changes them twice is for nothing', async () => {
    const outcome = await convert([wrong, wrong]);
    assertWithout(outcome, 'notes_changed', /^The AI’s clean-up changed \d notes, so this is the code without it\.$/);
    assert.equal(steps(outcome.rows), 'convert, check, llm, check: notes_changed, llm, check: notes_changed');
    assert.equal(outcome.usd, 2 * ONE);
    const slower = nicer.replace('120/4', '100/4');
    assertWithout(await convert([slower, slower]), 'notes_changed', /changed the tempo,/);
  });

  it('that does not run is told why', async () => {
    const broken = nicer.replace('.lpf(600)', '.lpf(600');
    const { result, asked, counted } = await convert([broken, nicer]);
    assert.deepEqual([result.code, counted], [nicer, 'repaired']);
    assert.match(asked[1].question, /It was rejected\. It does not run: Unexpected token/);
    assertWithout(await convert([broken, broken]), 'not_valid', /did not run any more/);
    assertWithout(await convert([{ text: '' }, { text: '' }]), 'not_valid', /did not run any more/);
  });

  it('that breaks off, or is refused, is not tried again', async () => {
    const cut = await convert([{ text: fence(nicer), stopReason: 'max_tokens' }]);
    assertWithout(cut, 'cut_off', /broke off/);
    assert.equal(steps(cut.rows), 'convert, check, llm');
    const refused = await convert([{ text: '', stopReason: 'refusal' }]);
    assertWithout(refused, 'refused', /did not want to/);
    assert.equal(cut.usd + refused.usd, 2 * ONE, 'both are paid');
    assert.match(report(cut.rows, 7), /\nllm: max_tokens +1\n/);
    assert.match(report(refused.rows, 7), /\nllm: refusal +1\n/);
  });

  it('is asked for again when the first call failed at once, and then there is no call to correct it', async () => {
    for (const error of [failure({ status: 429 }), failure({ status: 529 }), failure({ code: 'no_connection' })]) {
      const { result, asked, counted } = await convert([error, nicer]);
      assert.deepEqual([result.code, counted, asked[1].question], [nicer, 'same', asked[0].question]);
    }
    assertWithout(await convert([failure({ status: 500 }), wrong]), 'notes_changed', /changed \d notes/);
    assertWithout(await convert([failure({ status: 503 }), failure({ status: 503 })]), 'unavailable', /could not be reached/);
  });

  it('is not asked for again when nobody can answer it, or it took too long', async () => {
    for (const error of [failure({ status: 401 }), failure({ status: 400 }), failure({ code: 'too_slow' }), failure({})]) {
      const outcome = await convert([error]);
      assertWithout(outcome, 'unavailable', /could not be reached/);
      assert.equal(outcome.asked.length, 1);
    }
  });

  it('can be cancelled at every point', async () => {
    const at = async (answers, when) => {
      const stop = new AbortController();
      const outcome = await convert(answers.map((answer) => (typeof answer === 'function' ? answer(stop) : answer)), { signal: stop.signal, ...when });
      assert.equal(outcome.result.error?.code, 'cancelled', JSON.stringify(outcome.result.meta));
      assert.equal(outcome.counted, undefined, 'it is not counted');
      return outcome.asked.length;
    };
    const during = (stop) => () => new Promise((_, reject) => { stop.abort(); reject(new Error('Request was aborted.')); });
    const after = (answer) => (stop) => () => { setTimeout(() => stop.abort(), 50); return { ...PRICED, text: fence(answer) }; };
    const pausing = (stop) => () => { setTimeout(() => stop.abort(), 5); throw failure({ status: 529 }); };
    assert.equal(await at([during]), 1, 'while the AI is thinking');
    assert.equal(await at([after(nicer)]), 1, 'while its code is compared');
    assert.equal(await at([pausing]), 1, 'before the call is made again');
    assert.equal(await at([wrong, during]), 2, 'while the AI corrects it');
    assert.equal(await at([wrong, after(nicer)]), 2, 'while that is compared');
  });

  it('works with the fake AI, which can damage a note', async () => {
    const endings = [];
    for (const fakeDamage of [0, 1, 2]) {
      const fake = createLlmClient({ llm: { ...config.llm, provider: 'fake', fakeDamage } });
      const g = await generateCode({ mode: 'm2s+polish', events: band.events, tempoBpm: band.bpm, config, llm: fake });
      endings.push(g.meta.cleanUp);
      assert.equal(g.code === g.rawCode, fakeDamage === 2);
    }
    assert.deepEqual(endings, ['same', 'repaired', 'notes_changed']);
  });
});
