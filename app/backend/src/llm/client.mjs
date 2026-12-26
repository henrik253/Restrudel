// client.mjs — LLM completion with three sources:
//   sdk  — @anthropic-ai/sdk when ANTHROPIC_API_KEY is set
//   cli  — `claude -p --model <m>` headless fallback (prompt via stdin)
//   fake — canned code, no network (LLM_PROVIDER=fake; hermetic tests)
import { runCommand } from '../lib/subprocess.mjs';
import { tokenCost } from './prices.mjs';

// Canned pattern matching the mock transcriber's density (14 onsets/cycle).
const FAKE_CODE = `stack(
  s("bd bd bd bd").bank("RolandTR909"),
  s("~ sd ~ sd").bank("RolandTR909"),
  s("~ hh ~ hh ~ hh ~ hh").bank("RolandTR909"),
  note("a1 c2 e2 g2").s("sawtooth").lpf(800).release(.1)
)`;

/** The same client with a stopwatch: one row of numbers per call (lib/measure.mjs). */
export const measuredLlm = (llm, measure) => ({
  complete: (...args) => measure('llm', async (row) => {
    const res = await llm.complete(...args);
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
  const { provider, model, apiKey, timeoutMs } = config.llm;

  if (provider === 'fake') {
    return {
      async complete() {
        return { text: '```js\n' + FAKE_CODE + '\n```', model: 'fake', source: 'fake' };
      },
    };
  }

  if (apiKey) {
    let client = null;
    return {
      async complete(system, prompt, { signal, maxTokens = 2000 } = {}) {
        if (!client) {
          const { default: Anthropic } = await import('@anthropic-ai/sdk');
          client = new Anthropic({ apiKey, timeout: timeoutMs });
        }
        const resp = await client.messages.create(
          {
            model,
            max_tokens: maxTokens,
            system,
            messages: [{ role: 'user', content: prompt }],
          },
          { signal },
        );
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
