// client.test.mjs — what goes over the wire to the language model, and what comes back.
// The model itself is not asked: a small server answers in its place.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { after, beforeEach, describe, it } from 'node:test';

import { createLlmClient, failedAtOnce, measuredLlm } from '../src/llm/client.mjs';
import { loadConfig } from '../src/config.mjs';
import { measurer } from '../src/lib/measure.mjs';
import { closeAfterEach } from './helpers.mjs';

// No test here may reach the real one, not even by a slip.
beforeEach(() => { process.env.ANTHROPIC_BASE_URL = 'http://127.0.0.1:9'; });
after(() => { delete process.env.ANTHROPIC_BASE_URL; });
const closing = closeAfterEach();
const ANSWER = { id: 'msg', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } };

/** A client for `model` in front of a server that answers with this. */
async function clientFor(settings, answer) {
  const asked = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    asked.push(JSON.parse(Buffer.concat(chunks)));
    const [status, body] = answer ?? [200, { ...ANSWER, content: [{ type: 'text', text: 'ok' }] }];
    if (status === 'never') return;
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  closing({ close: () => { server.closeAllConnections(); server.close(); } });
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${server.address().port}`;
  const { llm } = loadConfig({ ANTHROPIC_API_KEY: 'test-key', ...settings });
  const client = createLlmClient({ llm });
  const rows = [];
  const measured = measuredLlm(client, measurer((row) => rows.push(row)));
  return { asked, server, rows, ask: (options) => measured.complete('system', 'prompt', options) };
}

describe('a question to the language model', () => {
  it('goes to Haiku 5.5, which thinks a little and has room for it', async () => {
    const { asked, ask } = await clientFor({});
    await ask({ maxTokens: 3000 });
    assert.deepEqual(asked, [{
      model: 'claude-haiku-5-5', max_tokens: 7000, output_config: { effort: 'low' }, system: 'system', messages: [{ role: 'user', content: 'prompt' }],
    }]);
    await ask({ maxTokens: 15_000 });
    assert.equal(asked[1].max_tokens, 16_000, 'and never more');
  });

  it('says how much to think only to a model that understands it', async () => {
    for (const [model, understands] of [
      ['claude-haiku-4-5', false], ['claude-haiku-4-5-20251001', false], ['claude-sonnet-4-5', false], ['claude-opus-4-1', false], ['a-model-of-tomorrow', false],
      ['claude-sonnet-5-6', true], ['claude-opus-4-6', true], ['claude-haiku-5-5-20261101', true],
    ]) {
      const { asked, ask } = await clientFor({ LLM_MODEL: model, LLM_EFFORT: 'high' });
      await ask({ maxTokens: 700 });
      assert.deepEqual([asked[0].output_config, asked[0].max_tokens], understands ? [{ effort: 'high' }, 4700] : [undefined, 700], model);
    }
    assert.throws(() => loadConfig({ LLM_EFFORT: 'lots' }), /LLM_EFFORT=lots cannot be used\. It has to be one of: low, medium, high, xhigh, max\./);
  });

  it('gets the text of the answer, without what was thought before it', async () => {
    const { ask } = await clientFor({}, [200, { ...ANSWER, content: [{ type: 'thinking', thinking: 'one? ', signature: 'x' }, { type: 'text', text: 'one ' }, { type: 'text', text: 'two' }] }]);
    const { text, stopReason, ran } = await ask();
    assert.deepEqual([text, stopReason, ran], ['one two', 'end_turn', 'claude-haiku-5-5']);
    const refused = await clientFor({}, [200, { ...ANSWER, stop_reason: 'refusal', content: [] }]);
    assert.deepEqual((({ text: t, stopReason: s }) => [t, s])(await refused.ask()), ['', 'refusal']);
  });

  it('is asked once. Whoever asks decides about a second time', async () => {
    const now = () => Date.now();
    for (const status of [429, 500, 529]) {
      const { asked, ask } = await clientFor({}, [status, { type: 'error', error: { type: 'overloaded_error', message: 'busy' } }]);
      await assert.rejects(ask(), (e) => e.status === status && failedAtOnce(e, now()) && !failedAtOnce(e, now() - 20_000));
      assert.equal(asked.length, 1);
    }
    const wrong = await clientFor({}, [400, { type: 'error', error: { type: 'invalid_request_error', message: 'no' } }]);
    await assert.rejects(wrong.ask(), (e) => e.status === 400 && !failedAtOnce(e, now()));
  });

  it('ends after a minute, and says whether that was the time or the connection', async () => {
    assert.equal(loadConfig({}).llm.timeoutMs, 60_000);
    const slow = await clientFor({ LLM_TIMEOUT_MS: '200' }, ['never']);
    const start = Date.now();
    await assert.rejects(slow.ask(), (e) => e.code === 'too_slow' && !failedAtOnce(e, Date.now()));
    assert.ok(Date.now() - start < 30_000, `${Date.now() - start} ms`);
    const gone = await clientFor({});
    gone.server.close();
    await assert.rejects(gone.ask(), (e) => e.code === 'no_connection' && failedAtOnce(e, Date.now()));
    assert.deepEqual([slow, gone].map(({ rows: [{ error, usd }] }) => [error, usd]), [['too_slow', undefined], ['no_connection', 0]],
      'nobody knows what the slow one has cost, and the other one has cost nothing');
  });
});
