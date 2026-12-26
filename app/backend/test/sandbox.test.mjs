// sandbox.test.mjs — generated code must not reach our keys, files or processes,
// and must not get the server into trouble. The cases are what a visitor could
// try to have the LLM write.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';

import { runCommand } from '../src/lib/subprocess.mjs';
import { validateStrudel } from '../src/llm/validate.mjs';
import { SANDBOX_FLAGS } from '../src/sandbox/index.mjs';
import { findDataGenDir, testConfig } from './helpers.mjs';

const dataGenDir = findDataGenDir();
const skip = dataGenDir ? false : 'data_gen node_modules not installed (run npm install in data_gen/)';
const config = testConfig({ dataGenDir });

/** Let the code look at something and report what it found: a thrown error comes back to us. */
async function look(expression) {
  const v = await validateStrudel(`(() => { throw new Error('found ' + (${expression})); })()`, { config });
  assert.equal(v.ok, false);
  return v.error;
}

describe('what generated code can reach', { skip }, () => {
  before(() => { process.env.ANTHROPIC_API_KEY = 'secret-of-this-test'; });
  after(() => { delete process.env.ANTHROPIC_API_KEY; });

  it('finds no way to Node, also not through a constructor', async () => {
    const names = "['process', 'require', 'module', 'fetch', 'WebSocket', 'Buffer', 'Deno', 'Bun']";
    assert.equal(await look(`${names}.filter((n) => n in globalThis).join()`), 'found ');
    assert.equal(
      await look("s('bd').constructor.constructor('return typeof process + typeof require')()"),
      'found undefinedundefined',
    );
  });

  it('cannot import a module', async () => {
    for (const name of ['node:fs', 'node:child_process', 'https://example.com/x.mjs']) {
      const v = await validateStrudel(`import('${name}').then(() => s('bd'))`, { config });
      assert.equal(v.ok, false, name);
      assert.match(v.error, /could not load module/);
    }
  });

  it('runs in a process that may not read, write or start anything itself', async () => {
    // The second layer, for the day somebody finds a hole in the first.
    const probe = `
      const { readFileSync, writeFileSync } = await import('node:fs');
      const { spawnSync } = await import('node:child_process');
      const code = (f) => { try { f(); return 'allowed'; } catch (e) { return e.code; } };
      console.log([
        code(() => readFileSync(${JSON.stringify(join(config.repoRoot, 'app/backend/.env.example'))})),
        code(() => readFileSync('/proc/' + process.ppid + '/environ')),
        code(() => writeFileSync('/tmp/restrudel-probe', '')),
        code(() => { const r = spawnSync('/bin/true'); if (r.error) throw r.error; }),
      ].join());`;
    const args = [...SANDBOX_FLAGS, '--input-type=module', '-e', probe];
    const { stdout } = await runCommand(process.execPath, args, { env: {} });
    assert.equal(stdout.trim(), Array(4).fill('ERR_ACCESS_DENIED').join());
  });
});

describe('code that misbehaves', { skip }, () => {
  const error = async (code) => {
    const v = await validateStrudel(code, { config: { ...config, validateTimeoutMs: 6000 } });
    assert.equal(v.ok, false);
    return v.error;
  };

  it('is stopped when it never ends', async () => {
    assert.match(await error('(async () => { while (true) await 0; })()'), /timed out/);
    assert.match(await error('new Promise(() => {})'), /never happens/);
  });

  it('is stopped when it takes all memory or stack', async () => {
    assert.match(await error('new Uint8Array(2e8)'), /out of memory/);
    assert.match(await error('(() => { const f = (n) => f(n + 1) + 1; return f(0); })()'), /stack/);
  });

  it('cannot pass on anything but a number of events or a short error', async () => {
    const answers = ['{"ok":true,"events":"many"}', '{"ok":true,"events":-1}', '{"ok":true}', 'null', '7', '[]'];
    for (const answer of answers) {
      assert.match(await error(`(() => { JSON.stringify = () => '${answer}'; return s('bd'); })()`), /no usable result/, answer);
    }
    assert.match(await error("(() => { JSON.stringify = () => 'no\\n{\"ok\":true,\"events\":4}'; return s('bd'); })()"), /JSON/);
    assert.equal((await error("(() => { throw new Error('x'.repeat(1e7)); })()")).length, 500);
  });
});

describe('the engine in the sandbox', { skip }, () => {
  it('follows the rules of the REPL, and has nothing that only strudel.cc adds to it', async () => {
    const check = (code) => validateStrudel(code, { config });
    assert.deepEqual(await check('$: s("bd")\n_$: s("sd*4")\nall(x => x.fast(2))'), { ok: true, events: 8 });
    assert.match((await check("samples('github:a/b'); s('bd')")).error, /'samples' is not defined/);
    assert.match((await check('note("c3")._pianoroll()')).error, /not a function/);
  });

  it('counts the same events as plain Node, for our own songs', async () => {
    // Trusted code from this repo, so evaluating it here is fine.
    const { evalStrudel } = await import(pathToFileURL(join(dataGenDir, 'strudel_eval.mjs')));
    const file = await readFile(join(config.repoRoot, 'corpus/gpt_5_5/gpt_5_5_songs.js'), 'utf8');
    const songs = [...file.matchAll(/= `(.*?)`/gs)].map((m) => m[1]).slice(0, 5);
    assert.equal(songs.length, 5);
    for (const song of songs) {
      const { pattern, cps } = await evalStrudel(song);
      const events = pattern.queryArc(0, 4, { _cps: cps }).filter((h) => h.hasOnset()).length;
      assert.deepEqual(await validateStrudel(song, { config }), { ok: true, events });
    }
  });
});

describe('helper programs', () => {
  it('do not get our keys', async () => {
    process.env.RUNPOD_API_KEY = 'secret-of-this-test';
    try {
      const { stdout } = await runCommand(process.execPath, ['-p', 'JSON.stringify(process.env)']);
      assert.ok(!stdout.includes('secret-of-this-test'));
      assert.ok(JSON.parse(stdout).PATH, 'but they still find their programs');
    } finally {
      delete process.env.RUNPOD_API_KEY;
    }
  });

  const more = 'x'.repeat(3_000_000); // more than a pipe holds

  it('may end without reading their input', async () => {
    await assert.rejects(runCommand(process.execPath, ['-e', 'process.exit(3)'], { input: more }), /exited with code 3/);
  });

  it('can be cancelled while they still get their input', async () => {
    const stop = new AbortController();
    const running = runCommand(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { input: more, signal: stop.signal });
    setTimeout(() => stop.abort(), 300);
    await assert.rejects(running, { code: 'cancelled' });
  });
});
