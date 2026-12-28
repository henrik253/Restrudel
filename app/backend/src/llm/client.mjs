// client.mjs — LLM completion with three sources:
//   sdk  — @anthropic-ai/sdk when ANTHROPIC_API_KEY is set
//   cli  — `claude -p --model <m>` headless fallback (prompt via stdin)
//   fake — answers of its own, no network (LLM_PROVIDER=fake; hermetic tests)
import { setTimeout as sleep } from 'node:timers/promises';

import { runCommand } from '../lib/subprocess.mjs';
import { ERR } from '../protocol.mjs';
import { tokenCost } from './prices.mjs';

/**
 * These models think before they answer, and `effort` says how much. All others answer 400
 * to it. Read on 2026-12-28 from https://platform.claude.com/docs/en/build-with-claude/effort.
 */
const THINKS = /^claude-(haiku-5-5|(sonnet|opus|fable|mythos)-5|opus-4-[5-8]|sonnet-4-6)/;
/** What they think counts as a part of the answer. Without room for it the code would break off. */
const ROOM_TO_THINK = 4000;
const MOST_TOKENS = 16_000;

/**
 * Was this a refusal that came at once, and may be over in a second: too many questions, a
 * fault over there, no connection? Nobody has worked for it, so asking again is not paid twice.
 */
export const failedAtOnce = (e, startedAt) =>
  (e.status === 429 || e.status >= 500 || e.code === 'no_connection') && Date.now() - startedAt < 10_000;

/** With these there never was a connection. Nobody has worked for it, so it has cost nothing. */
const NEVER_THERE = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);

/** The second before asking again. It ends at once when the work is cancelled. */
export const pause = (ms, signal) => sleep(ms, undefined, { signal }).catch(() => {
  throw Object.assign(new Error('cancelled'), { code: ERR.CANCELLED });
});

// Canned pattern matching the mock transcriber's density (14 onsets/cycle).
const FAKE_CODE = `stack(
  s("bd bd bd bd").bank("RolandTR909"),
  s("~ sd ~ sd").bank("RolandTR909"),
  s("~ hh ~ hh ~ hh ~ hh").bank("RolandTR909"),
  note("a1 c2 e2 g2").s("sawtooth").lpf(800).release(.1)
)`;

/**
 * The code that a fake model answers with. Asked to clean up a code, it gives it back with
 * other sounds. Its first `damaged` answers to a question also change a note: 1 is a
 * clean-up that has to be corrected, 2 one that is for nothing. The browser tests ask it, too.
 */
export function fakeAnswer(prompt, damaged = 0) {
  const code = /```js\n([^]*?)\n```/.exec(prompt)?.[1];
  if (!code) return FAKE_CODE; // there is only a description: write something
  const nicer = code
    .replace(/\.sound\("\w+"\)/g, '.s("sawtooth").lpf(800).release(.1)')
    .replace('.bank("RolandTR909")', '.bank("RolandTR909").gain(.8)');
  if ((prompt.includes('Your answer was') ? 2 : 1) > damaged) return nicer;
  const higher = nicer.replace(/\b([a-g][#b]?)(\d)\b/, (_, tone, octave) => `${tone}${Number(octave) + 1}`);
  return higher === nicer ? nicer.replace(/\bbd\b/, 'cp') : higher;
}

/** The same client with a stopwatch: one row of numbers per call (lib/measure.mjs). */
export const measuredLlm = (llm, measure) => ({
  complete: (...args) => measure('llm', async (row) => {
    const res = await llm.complete(...args).catch((e) => {
      if (NEVER_THERE.has(e.cause?.cause?.code)) row.usd = 0;
      throw e;
    });
    row.model = res.ran ?? res.model;
    row.tokensIn = res.usage?.input_tokens;
    row.tokensOut = res.usage?.output_tokens;
    row.stopReason = res.stopReason;
    row.usd = res.source === 'fake' ? 0 : tokenCost(res.ran, res.usage);
    return res;
  }),
});

/** @returns {{complete: (system, prompt, {signal, maxTokens}) => Promise<{text, model, source, ran?, usage?, stopReason?}>}} */
export function createLlmClient(config) {
  const { provider, model, effort, apiKey, timeoutMs, fakeDamage } = config.llm;

  if (provider === 'fake') {
    return {
      async complete(system, prompt) {
        return { text: `\`\`\`js\n${fakeAnswer(prompt, fakeDamage)}\n\`\`\``, model: 'fake', source: 'fake' };
      },
    };
  }

  if (apiKey) {
    let client = null;
    return {
      /** `maxTokens` is for the text of the answer. Room to think comes on top of it. */
      async complete(system, prompt, { signal, maxTokens = 2000 } = {}) {
        const { default: Anthropic } = await import('@anthropic-ai/sdk');
        // Whoever asks decides about a second try, and every call has a row of numbers.
        client ??= new Anthropic({ apiKey, timeout: timeoutMs, maxRetries: 0 });
        const thinks = THINKS.test(model);
        const resp = await client.messages.create(
          {
            model,
            max_tokens: thinks ? Math.min(maxTokens + ROOM_TO_THINK, MOST_TOKENS) : maxTokens,
            ...(thinks ? { output_config: { effort } } : {}),
            system,
            messages: [{ role: 'user', content: prompt }],
          },
          { signal },
        ).catch((e) => {
          // An error of the connection has no number, and a word says more than "internal".
          if (e instanceof Anthropic.APIConnectionTimeoutError) e.code = 'too_slow';
          else if (e instanceof Anthropic.APIConnectionError) e.code = 'no_connection';
          throw e;
        });
        // An answer can begin with what the model has thought: only the text is meant for us.
        const text = resp.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
        return {
          text, model, source: 'sdk', ran: resp.model, usage: resp.usage, stopReason: resp.stop_reason,
        };
      },
    };
  }

  // Claude Code headless fallback — uses the local login, same model. The prompt
  // contains the visitor's guidance, so the CLI starts with no tools (it cannot
  // read files or run commands) and in safe mode (it does not know your CLAUDE.md
  // or MCP servers): all it can do is write text.
  return {
    async complete(system, prompt, { signal } = {}) {
      const args = ['-p', '--model', model, '--tools', '', '--safe-mode', '--system-prompt', system];
      const { stdout } = await runCommand('claude', args, {
        env: process.env, // the login can be in there
        input: prompt,
        timeoutMs,
        signal,
      });
      return { text: stdout, model, source: 'cli' };
    },
  };
}
