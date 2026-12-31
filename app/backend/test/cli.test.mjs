// cli.test.mjs — `npm run convert`: the same conversion as on the website, for a list of songs, into a folder
// that can go on, and two such folders next to each other. The GPU and the AI are fakes.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { constants, getPriority } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, beforeEach, describe, it } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import toneMidi from '@tonejs/midi';

import { main } from '../src/cli.mjs';
import { HOLD } from '../src/budget.mjs';
import { runCommand } from '../src/lib/subprocess.mjs';
import { fakeAnswer } from '../src/llm/client.mjs';
import { compare, report } from '../src/report.mjs';
import { readRun } from '../src/run.mjs';
import { createApp } from '../src/server.mjs';
import {
  closeAfterEach,
  fakeRunpod,
  findDataGenDir,
  makeTestWav,
  noSqlite,
  openTab,
  tempDir,
  testConfig,
  until,
} from './helpers.mjs';

const CLI = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
const EXAMPLES = fileURLToPath(new URL('../songs.example.json', import.meta.url));
const FUR_ELISE = fileURLToPath(new URL('../../frontend/public/examples/fur-elise-piano.mp3', import.meta.url));
const dataGenDir = findDataGenDir();
const hasFfmpeg = await runCommand('ffmpeg', ['-version'], { timeoutMs: 5000 }).then(
  () => true,
  () => false,
);
const skip = noSqlite || (hasFfmpeg ? false : 'ffmpeg not installed');
const skipEngine = skip || (dataGenDir ? false : 'data_gen has no node_modules');

const closing = closeAfterEach();
// The client takes this address from the environment of the process. A test that needs an AI starts one, and no
// mistake here may ever ask the real one.
beforeEach(() => {
  process.env.ANTHROPIC_BASE_URL = 'http://127.0.0.1:9';
});
after(() => {
  delete process.env.ANTHROPIC_BASE_URL;
});

/** An AI in this process that cleans up like the stand-in, and keeps every question in `asked`. */
async function fakeAi() {
  const ai = { asked: [], close: () => server.close() };
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const question = JSON.parse(Buffer.concat(chunks));
    ai.asked.push(question);
    const text = `\`\`\`js\n${fakeAnswer(question.messages[0].content)}\n\`\`\``;
    const usage = { input_tokens: 1000, output_tokens: 300 };
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        type: 'message',
        role: 'assistant',
        model: question.model,
        stop_reason: 'end_turn',
        content: [{ type: 'text', text }],
        usage,
      }),
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${server.address().port}`;
  return ai;
}
const note = (onset_s, pitch, program, is_drum = false) => ({
  onset_s,
  offset_s: onset_s + 0.4,
  pitch,
  velocity: 90,
  program,
  is_drum,
});
/** Two bars at about 104: a bass, a tune, a bass drum. */
const OUTPUT = {
  events: [0, 1, 2, 3, 4, 5, 6, 7].flatMap((beat) => {
    const at = 0.31 + beat * 0.577;
    return [
      note(at, [40, 43, 45, 43][beat % 4], 38),
      note(at + 0.288, 64 + (beat % 3), 80),
      ...(beat % 2 ? [] : [note(at, 36, 128, true)]),
    ];
  }),
  tempo_bpm: 104.4,
  model_version: 'strudel-7',
};
const KEY = 'a-secret-key';

/** A folder with recordings, a GPU, and the command with its settings. */
async function world({ songs = ['one', 'two', 'three'], output = OUTPUT, env = {} } = {}) {
  const dir = tempDir();
  const gpu = closing(await fakeRunpod({ output }));
  for (const [i, id] of songs.entries()) writeFileSync(join(dir, `${id}.wav`), makeTestWav(5 + i));
  const list = (entries = songs.map((id) => ({ id, file: `${id}.wav`, length: 4 }))) => {
    writeFileSync(join(dir, 'songs.json'), JSON.stringify(entries));
    return 'songs.json';
  };
  const settings = {
    INIT_CWD: dir,
    TRANSCRIBER: 'runpod',
    RUNPOD_API_KEY: KEY,
    RUNPOD_ENDPOINT_ID: 'the-endpoint',
    RUNPOD_MODEL_VERSION: 'strudel-7',
    RUNPOD_BASE_URL: gpu.url,
    RUNPOD_POLL_INTERVAL_MS: '10',
    LLM_PROVIDER: 'fake',
    CODEGEN: 'm2s',
    DATA_GEN_DIR: '/nonexistent', // no engine: only a few tests need to know what a code plays
    ...env,
  };
  let changed = {};
  const at = (...path) => join(dir, ...path);
  list();
  return {
    dir,
    gpu,
    list,
    at,
    /** From now on these settings are other ones. */
    set: (more) => {
      changed = more;
    },
    /** In this process. `said` is everything that it has printed, or the reason why it has not begun. */
    async convert(...argv) {
      const lines = [];
      const code = await main(argv, { env: { ...settings, ...changed }, say: (text) => lines.push(text) }).catch(
        (e) => {
          lines.push(e.message);
          return 'refused';
        },
      );
      return { code, said: lines.join('\n') };
    },
    /** In a process of its own. */
    begin(...argv) {
      const child = spawn(process.execPath, [CLI, ...argv], {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { PATH: process.env.PATH, TMPDIR: dir, ...settings, ...changed },
      });
      closing({ close: () => child.kill('SIGKILL') });
      child.said = '';
      for (const out of [child.stdout, child.stderr])
        out.on('data', (text) => {
          child.said += text;
        });
      child.ended = once(child, 'close').then(([code]) => code);
      return child;
    },
    run: (name) => readRun(at(name)),
  };
}

const ids = (rows) => rows.map((row) => row.id);
const filesIn = (dir) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));

describe('the same song on the website and from the command line', { skip: skipEngine }, () => {
  /** On the website: upload it, mark a part, and perhaps type a tempo when the code is there. */
  async function onTheWebsite(gpu, { start: from, length, prompt, tempo, codegen, model }) {
    const app = closing(
      createApp(
        testConfig({
          transcriber: 'runpod',
          runpod: { apiKey: 'k', endpointId: 'e', modelVersion: 'strudel-7', baseUrl: gpu.url, pollIntervalMs: 10 },
          llm: { apiKey: KEY },
          dataGenDir,
          logLevel: 'error',
        }),
      ),
    );
    await new Promise((r) => {
      app.server.listen(0, '127.0.0.1', r);
    });
    const { port } = app.server.address();
    const sent = await fetch(`http://127.0.0.1:${port}/api/upload`, { method: 'POST', body: readFileSync(FUR_ELISE) });
    const { uploadId } = await sent.json();
    const { ws, inbox } = closing(await openTab(port, { protocol: 2 }));
    const end = async (revision) => {
      const isEnd = (m) => ['job.result', 'job.error'].includes(m.type) && m.revision === revision;
      const m = await inbox.next(isEnd, { timeoutMs: 60_000 });
      assert.equal(m.type, 'job.result', m.message);
      return m;
    };
    ws.send(
      JSON.stringify({
        type: 'job.create',
        requestId: 'r',
        uploadId,
        prompt,
        codegen,
        model,
        snippet: { selStartSec: from, selEndSec: from + length },
      }),
    );
    const first = await end(1);
    if (tempo === undefined) return first;
    ws.send(JSON.stringify({ type: 'job.regenerate', jobId: first.jobId, bpmOverride: tempo }));
    return end(2);
  }

  for (const [what, song, settings] of [
    ['with a wish', { start: 3, length: 7, prompt: 'darker' }, { codegen: 'm2s+polish', model: 'auto' }],
    ['by our own program, with the other model', { start: 0, length: 5.5 }, { codegen: 'm2s', model: 'base' }],
    ['with a tempo that was typed', { start: 3, length: 7, tempo: 91.26 }, { codegen: 'm2s+polish', model: 'auto' }],
    ['written by the AI alone', { start: 3, length: 7, prompt: 'darker' }, { codegen: 'llm', model: 'finetuned' }],
  ]) {
    it(`has the same code ${what}`, async () => {
      const ai = closing(await fakeAi());
      const { gpu, list, convert, run } = await world({
        env: { DATA_GEN_DIR: dataGenDir, LLM_PROVIDER: 'auto', ANTHROPIC_API_KEY: KEY },
      });
      const page = await onTheWebsite(gpu, { ...song, ...settings });
      const question = ai.asked.at(-1);
      const before = ai.asked.length;
      const songs = list([{ id: 'elise', file: FUR_ELISE, ...song }]);
      const { code, said } = await convert(
        songs,
        '--out',
        'a',
        '--codegen',
        settings.codegen,
        '--model',
        settings.model,
      );
      assert.equal(code, 0, said);
      const a = run('a');
      const { tempoBpm, events } = a.notes('elise');
      assert.equal(a.code('elise'), `${page.code}\n`);
      assert.deepEqual(events, page.events);
      assert.equal(a.rows[0].tempo, page.tempoBpm);
      assert.equal(tempoBpm, song.tempo ? 91.3 : OUTPUT.tempo_bpm);
      assert.deepEqual([a.rows[0].codegen, a.rows[0].cleanUp], [page.codegen, page.meta.cleanUp ?? null]);
      const [there, here] = gpu.runs.map((one) => JSON.stringify(one.input));
      assert.ok(there === here && gpu.runs.length === 2, 'the GPU got the same sound and the same question');
      assert.deepEqual(ai.asked.slice(before), settings.codegen === 'm2s' ? [] : [question], 'and so did the AI');
    });
  }

  it('says how many notes the code plays', async () => {
    const { convert, run } = await world({ songs: ['one'], env: { DATA_GEN_DIR: dataGenDir } });
    await convert('songs.json', '--out', 'a');
    const [{ heard, written }] = run('a').rows;
    assert.deepEqual([heard, written], [20, 20]);
  });
});

describe('a list of songs', { skip }, () => {
  it('is wrong: every mistake is said, and nothing begins', async () => {
    const { gpu, dir, list, convert } = await world();
    const file = 'one.wav';
    list([
      { id: 'One', file },
      { file },
      { id: 'a' },
      { id: 'b', file, start: '3', length: 0 },
      { id: 'c', file, tempo: 20 },
      { id: 'd', file, lock: true },
      { id: 'e', file, locked: 'yes' },
      { id: 'f', file },
      { id: 'f', file },
    ]);
    const { code, said } = await convert('songs.json', '--out', 'a');
    assert.equal(code, 'refused');
    assert.deepEqual(
      said
        .split('\n')
        .map(
          (line) => /^(.+?): .*?"?(\w+)"?(?: has|\. There| the list twice|$)/.exec(line)?.slice(1).join(' ') ?? line,
        ),
      [
        'One id',
        'song 2 id',
        'a file',
        'b start',
        'b length',
        'c tempo',
        'd lock',
        'e locked',
        'f is on the list twice',
      ],
    );
    list([
      { id: 'gone', file: 'gone.wav' },
      { id: 'late', file, start: 3, length: 4 },
      { id: 'long', file: 'three.wav', length: 2 },
    ]);
    const second = await convert('songs.json', '--out', 'a');
    assert.deepEqual(
      second.said.split('\n').map((line) => line.split(':')[0]),
      ['gone', 'late', 'long'],
    );
    assert.ok(!existsSync(join(dir, 'a')) && gpu.runs.length === 0);
  });

  it('has locked songs: they run only when the command says so, and the report says that they did', async () => {
    const { gpu, list, at, convert, run } = await world();
    list(
      ['one', 'two', 'three'].map((id) => ({
        id,
        file: `${id}.wav`,
        length: 4,
        ...(id === 'two' ? { locked: true } : {}),
      })),
    );
    const open = await convert('songs.json', '--out', 'a');
    assert.deepEqual(ids(run('a').rows), ['one', 'three']);
    assert.match(open.said, /Not in this run: 1 song of the list, locked/);
    assert.match(readFileSync(at('a', 'report.txt'), 'utf8'), /Left out: 1 song that is locked/);
    assert.ok(!/LOCKED/.test(open.said));

    const locked = await convert('songs.json', '--out', 'b', '--locked');
    assert.deepEqual(ids(run('b').rows), ['two']);
    assert.match(locked.said, /1 song, LOCKED/);
    assert.match(readFileSync(at('b', 'report.txt'), 'utf8'), /These are the LOCKED songs/);
    assert.match(compare(run('b'), run('b')), /These are the LOCKED songs/);

    const again = await convert('--notes', 'b', '--out', 'c');
    assert.equal(again.code, 'refused');
    assert.match(again.said, /--locked/);
    assert.equal(gpu.runs.length, 3);
  });

  it('can be one song, named on the command line', async () => {
    const { convert, run } = await world();
    const { code } = await convert(
      'two.wav',
      '--start',
      '1',
      '--length',
      '3.5',
      '--tempo',
      '90',
      '--prompt',
      'soft',
      '--out',
      'a',
    );
    assert.equal(code, 0);
    const [{ audio, ...song }] = run('a').run.songs;
    assert.deepEqual(song, { id: 'two', file: 'two.wav', start: 1, length: 3.5, tempo: 90, prompt: 'soft' });
    assert.equal(run('a').rows[0].tempo, 90);
    for (const wrong of [
      ['--start', 'x'],
      ['--tempo', ''],
      ['--limit', 'much'],
      ['--codegen', 'best'],
      ['--model', 'v2'],
      ['--tmpo', '90'],
    ]) {
      assert.equal(
        (await convert('two.wav', '--length', '3', ...wrong, '--out', 'b')).code,
        'refused',
        wrong.join(' '),
      );
    }
  });
});

describe('the folder of a run', { skip }, () => {
  it('has what was asked, a row per song, and the notes, the MIDI and the code of each', async () => {
    const { convert, at, run } = await world({ output: { ...OUTPUT, timings: { load_s: 1 } } });
    assert.equal((await convert('songs.json', '--out', 'a')).code, 0);
    const { run: asked, rows, notes, code } = run('a');
    assert.match(asked.version, /^[0-9a-f]{10}(\+[0-9a-f]{8})?$/);
    assert.deepEqual(asked.listening, {
      transcriber: 'runpod',
      model: 'auto',
      modelVersion: 'strudel-7',
      baseModelVersion: 'base-2024',
      classifierEnabled: true,
    });
    assert.deepEqual(asked.writing, { codegen: 'm2s' });
    assert.deepEqual(
      asked.songs.map(({ id, start: from, length }) => [id, from, length]),
      [
        ['one', 0, 4],
        ['two', 0, 4],
        ['three', 0, 4],
      ],
    );
    const [row] = rows;
    assert.deepEqual(
      [row.status, row.error, row.model, row.heard, row.codegen],
      ['done', null, 'strudel-7', 20, 'm2s'],
    );
    assert.deepEqual(Object.keys(row.seconds), ['cut', 'queue', 'transcribe', 'convert', 'check']);
    assert.ok(row.listening > 0 && row.writing > 0 && row.usd > 0 && row.letters === code('one').length - 1);
    const midi = new toneMidi.Midi(readFileSync(at('a', 'songs', 'one', 'notes.mid')));
    const played = midi.tracks.flatMap((track) =>
      track.notes.map((n) => [
        track.channel === 9,
        track.channel === 9 ? null : track.instrument.number,
        n.midi,
        n.time,
      ]),
    );
    const heard = notes('one').events.map((e) => [e.channel === 'drums', e.program ?? null, e.pitch, e.onset]);
    const sorted = (list) => list.map((n) => [...n.slice(0, 3), n[3].toFixed(2)].join(' ')).sort();
    assert.deepEqual(sorted(played), sorted(heard));
    const text = readFileSync(at('a', 'report.txt'), 'utf8');
    for (const id of ids(rows)) assert.match(text, new RegExp(`^${id} .* 20 `, 'm'));
  });

  it('has no key and no address in it, not even where a song has failed', async () => {
    const { gpu, dir, at, convert } = await world();
    gpu.begins = 401;
    await convert('songs.json', '--out', 'a');
    gpu.begins = 'COMPLETED';
    await convert('songs.json', '--out', 'a');
    const files = filesIn(at('a'));
    assert.ok(files.length > 10);
    for (const file of files) {
      const content = readFileSync(file, 'latin1');
      for (const secret of [KEY, 'the-endpoint', gpu.url, '127.0.0.1', dir]) {
        assert.ok(!content.includes(secret), `${file} has ${secret === KEY ? 'the key' : secret}`);
      }
    }
  });

  it('is not one with other things in it, and not one in the repository', async (t) => {
    const { gpu, at, convert } = await world();
    mkdirSync(at('data'));
    writeFileSync(at('data', 'restrudel.db'), 'the database of a server');
    assert.match((await convert('songs.json', '--out', 'data')).said, /other things/);
    assert.deepEqual(readdirSync(at('data')), ['restrudel.db']);
    const inside = resolve(EXAMPLES, '..', 'a-run');
    t.after(() => rmSync(inside, { recursive: true, force: true }));
    assert.match((await convert('songs.json', '--out', inside)).said, /outside of the repository/);
    assert.ok(!existsSync(inside) && gpu.runs.length === 0);
  });
});

describe('a run that was stopped', { skip }, () => {
  it('goes on where it was after a crash, and nothing is paid twice', async () => {
    const { gpu, begin, at, run } = await world();
    const first = begin('songs.json', '--out', 'a');
    await until('the first song', () => first.said.includes('1/3 one'));
    // The second one is at the GPU, or the third: hold whatever comes next.
    gpu.begins = 'IN_PROGRESS';
    await until(
      'a song at the GPU that is not over',
      () => gpu.runs.at(-1).status === 'IN_PROGRESS' && gpu.runs.at(-1).asked > 1,
    );
    first.kill('SIGKILL');
    await first.ended;
    const sent = gpu.runs.length;
    const before = readFileSync(at('a', 'rows.json'), 'utf8');
    gpu.begins = 'COMPLETED';
    for (const one of gpu.runs) one.status = 'COMPLETED';
    const second = begin('songs.json', '--out', 'a');
    assert.equal(await second.ended, 0, second.said);
    assert.match(second.said, /1 done already|2 done already/);
    assert.equal(gpu.runs.length, 3, `${sent} were sent before the crash, and none of them again`);
    assert.deepEqual(ids(run('a').rows), ['one', 'two', 'three']);
    for (const row of JSON.parse(before))
      assert.deepEqual(
        run('a').rows.find((r) => r.id === row.id),
        row,
      );

    const third = begin('songs.json', '--out', 'a');
    assert.equal(await third.ended, 0);
    assert.equal(gpu.runs.length, 3, 'a run that is through does nothing');
  });

  it('by Ctrl-C, which arrives twice, leaves the GPU at work and asks for its result later', async () => {
    const { gpu, begin, run } = await world();
    gpu.begins = 'IN_PROGRESS';
    let letGo;
    gpu.taking = new Promise((r) => {
      letGo = r;
    });
    const first = begin('songs.json', '--out', 'a');
    await until('the snippet to be on its way', () => gpu.runs.length === 1);
    first.kill('SIGINT');
    await delay(300);
    first.kill('SIGINT');
    await delay(300);
    letGo(); // only now it can know what to ask for the next time
    assert.equal(await first.ended, 1, first.said);
    assert.match(first.said, /Stopped\. The same command goes on\./);
    assert.deepEqual([gpu.runs.length, gpu.cancelled], [1, []]);
    gpu.begins = 'COMPLETED';
    gpu.runs[0].status = 'COMPLETED';
    const second = begin('songs.json', '--out', 'a');
    assert.equal(await second.ended, 0, second.said);
    assert.deepEqual([gpu.runs.length, run('a').rows.length], [3, 3]);
  });

  it('tries again what failed by our fault, after the songs that had no turn, and nothing else', async () => {
    const { gpu, set, convert, run } = await world({ songs: ['one', 'two', 'three', 'four'] });
    gpu.begins = 500;
    set({ RUNPOD_MAX_WAIT_MS: '50', RUNPOD_REQUEST_TIMEOUT_MS: '10' });
    const failed = await convert('songs.json', '--out', 'a');
    assert.deepEqual([failed.code, gpu.runs.length], [1, 3], 'three in a row are enough');
    assert.match(failed.said, /three songs in a row/);
    assert.deepEqual(
      run('a').rows.map((row) => row.error),
      Array(3).fill('gpu_timeout'),
    );
    gpu.begins = 'COMPLETED';
    const order = [];
    const { code, said } = await convert('songs.json', '--out', 'a');
    for (const line of said.split('\n')) if (/^\d\/4/.test(line)) order.push(line.split(/[ :]/)[1]);
    assert.deepEqual([code, order, gpu.runs.length], [0, ['four', 'one', 'two', 'three'], 7]);
    assert.ok(run('a').rows.every((row) => row.status === 'done'));

    const silent = await world({ output: { events: [], tempo_bpm: 120 } });
    assert.equal((await silent.convert('songs.json', '--out', 'a')).code, 0, 'to hear nothing is an answer');
    assert.deepEqual(
      silent.run('a').rows.map((row) => [row.error, row.heard]),
      Array(3).fill(['nothing_heard', 0]),
    );
    await silent.convert('songs.json', '--out', 'a');
    assert.equal(silent.gpu.runs.length, 3);
  });

  it('is not another run: with other settings or songs the folder is refused, and nothing changes', async () => {
    const { gpu, list, at, set, convert } = await world();
    await convert('songs.json', '--out', 'a');
    const before = readFileSync(at('a', 'run.json'), 'utf8');
    assert.match(
      (await convert('songs.json', '--out', 'a', '--codegen', 'm2s+polish')).said,
      /writing\.codegen: m2s → m2s\+polish/,
    );
    set({ RUNPOD_MODEL_VERSION: 'strudel-8' });
    assert.match((await convert('songs.json', '--out', 'a')).said, /listening\.modelVersion: strudel-7 → strudel-8/);
    set({});
    list([{ id: 'one', file: 'one.wav', length: 4, tempo: 90 }]);
    assert.match((await convert('songs.json', '--out', 'a')).said, /the songs, or what is asked of them/);
    list();
    writeFileSync(at('one.wav'), makeTestWav(6));
    assert.match(
      (await convert('songs.json', '--out', 'a')).said,
      /the songs, or what is asked of them/,
      'another recording under the same name',
    );
    assert.equal(readFileSync(at('a', 'run.json'), 'utf8'), before);
    assert.equal(gpu.runs.length, 3);
  });

  it('without its state does not begin again: the songs are paid already', async () => {
    const { gpu, at, convert } = await world();
    await convert('songs.json', '--out', 'a');
    writeFileSync(at('a', 'state', 'restrudel.db'), 'x'.repeat(5000));
    const { code, said } = await convert('songs.json', '--out', 'a');
    assert.equal(code, 'refused');
    assert.match(said, /--notes/);
    assert.equal(gpu.runs.length, 3);
    assert.equal((await convert('--notes', 'a', '--out', 'b')).code, 0);
    assert.equal(gpu.runs.length, 3);
  });

  it('stops when nothing can be written down any more, and goes on when that works again', async () => {
    const { gpu, at, convert, run } = await world();
    gpu.begins = 'IN_PROGRESS';
    const going = convert('songs.json', '--out', 'a');
    await until('the GPU at work', () => gpu.runs[0]?.asked > 1);
    const other = closing(new DatabaseSync(at('a', 'state', 'restrudel.db')));
    other.exec('BEGIN IMMEDIATE'); // the disk is as good as full
    gpu.begins = 'COMPLETED';
    gpu.runs[0].status = 'COMPLETED';
    const { code, said } = await going;
    assert.deepEqual([code, gpu.runs.length], [1, 1]);
    assert.match(said, /the folder cannot be written any more/);
    other.exec('ROLLBACK');
    assert.equal((await convert('songs.json', '--out', 'a')).code, 0);
    assert.deepEqual([gpu.runs.length, run('a').rows.length], [3, 3], 'the first one was not sent again');
  });

  it('is not run by two programs at the same time', async () => {
    const { gpu, begin } = await world();
    gpu.begins = 'IN_PROGRESS';
    const first = begin('songs.json', '--out', 'a');
    await until('the GPU at work', () => gpu.runs.length === 1);
    const second = begin('songs.json', '--out', 'a');
    await until('the second one to be refused', () => second.exitCode === 1);
    assert.match(second.said, /Another program is working in this folder/);
    assert.equal(gpu.runs.length, 1);
    first.kill('SIGKILL');
  });
});

describe('the money of a run', { skip }, () => {
  /** With this price a song costs 2 cents at the fake GPU. */
  const PRICE = { GPU_USD_PER_HOUR: '72', LIMITS: 'off' }; // what a server does without does not hold here

  it('is said before the start, and has a limit that ends the run and not a song', async () => {
    const { gpu, convert, run } = await world({ songs: ['one', 'two', 'three', 'four', 'five'], env: PRICE });
    const first = await convert('songs.json', '--out', 'a', '--limit', '0.09');
    assert.equal(first.code, 1);
    assert.match(
      first.said.split('\n1/5')[0],
      new RegExp(`up to \\$${HOLD.conversion} for each song, \\$0\\.2 for 5\\. It stops at \\$0\\.09\\.`),
    );
    assert.equal(gpu.runs.length, 3, '6 cents are spent, and the fourth could need 4 more');
    assert.match(first.said, /Stopped at the limit: about \$0\.06 of \$0\.09/);
    assert.ok(run('a').rows.every((row) => row.status === 'done') && run('a').run.spentUsd === 0.06);

    const same = await convert('songs.json', '--out', 'a', '--limit', '0.09');
    assert.deepEqual([same.code, gpu.runs.length], [1, 3], 'what was spent before counts');
    const more = await convert('songs.json', '--out', 'a', '--limit', '0.2');
    assert.match(more.said, /\$0\.08 for 2\. It stops at \$0\.2, and \$0\.06 are spent already/);
    assert.deepEqual([more.code, gpu.runs.length, run('a').run.spentUsd], [0, 5, 0.1]);
  });

  it('is a dollar when nobody says anything', async () => {
    const { convert, run } = await world();
    await convert('songs.json', '--out', 'a');
    assert.equal(run('a').run.limitUsd, 1);
  });

  it('is not that of the website: neither its limits nor its folder', async () => {
    const { convert, at, gpu, set } = await world();
    mkdirSync(at('website'));
    set({ LIMIT_USD_PER_DAY: '0', LIMIT_USD_PER_MONTH: '0', DATA_DIR: at('website'), STATE_DIRECTORY: at('website') });
    assert.equal((await convert('songs.json', '--out', 'a')).code, 0);
    assert.equal(gpu.runs.length, 3);
    assert.deepEqual(readdirSync(at('website')), []);
  });

  it('is nothing with the stand-in and with notes that are there, unless an AI writes', async () => {
    const { gpu, set, convert } = await world();
    await convert('songs.json', '--out', 'a');
    const stored = await convert('--notes', 'a', '--out', 'b', '--limit', '0');
    assert.equal(stored.code, 0, stored.said);
    assert.match(stored.said, /This costs nothing/);
    set({ TRANSCRIBER: 'mock' });
    assert.equal((await convert('songs.json', '--out', 'c', '--limit', '0')).code, 0);
    assert.equal(gpu.runs.length, 3);
    set({ LLM_PROVIDER: 'auto', ANTHROPIC_API_KEY: KEY });
    const polished = await convert('--notes', 'a', '--out', 'd', '--limit', '0', '--codegen', 'm2s+polish');
    assert.equal(polished.code, 1);
    assert.match(polished.said, /up to \$0\.02 for each song/);
  });
});

describe('the notes of an earlier run', { skip }, () => {
  it('are taken as they are: nobody listens, and only the writing is new', async () => {
    const { gpu, dir, list, set, convert, run } = await world();
    list([
      { id: 'one', file: 'one.wav', length: 4, tempo: 90 },
      { id: 'two', file: 'two.wav', length: 4 },
    ]);
    await convert('songs.json', '--out', 'a');
    for (const id of ['one', 'two']) writeFileSync(join(dir, `${id}.wav`), 'gone');
    set({ TRANSCRIBER: 'mock' });
    const { code, said } = await convert('--notes', 'a', '--out', 'b', '--codegen', 'm2s+polish');
    assert.equal(code, 0, said);
    const [a, b] = [run('a'), run('b')];
    assert.equal(gpu.runs.length, 2);
    for (const id of ['one', 'two']) assert.deepEqual(b.notes(id), a.notes(id));
    assert.deepEqual(
      b.rows.map((row) => [row.tempo, row.listening, row.usd]),
      a.rows.map((row) => [row.tempo, null, 0]),
    );
    assert.deepEqual([b.run.notesOf, b.run.listening, b.run.songs], ['a', a.run.listening, a.run.songs]);
    assert.match(
      compare(a, b),
      /What is different: writing\.codegen: m2s → m2s\+polish; writing\.ai: none → fake; writing\.effort: none → low\./,
    );
  });

  it('are missing for some songs: those stay out, and it is said', async () => {
    const { gpu, convert, run } = await world();
    gpu.begins = 'FAILED';
    const failing = convert('songs.json', '--out', 'a');
    await until('the first song', () => gpu.runs.length === 1);
    gpu.begins = 'COMPLETED';
    await failing;
    assert.deepEqual(
      run('a').rows.map((row) => row.error),
      ['gpu_failed', null, null],
    );
    const { said } = await convert('--notes', 'a', '--out', 'b');
    assert.match(said, /Not in this run: 1 song without notes in a/);
    assert.deepEqual(ids(run('b').rows), ['two', 'three']);
  });
});

describe('next to a server', { skip }, () => {
  it('a run has one place at the GPU, whatever the setting says, no port, and goes behind the visitors', async () => {
    const { gpu, begin, at, set } = await world({ env: { GPU_AT_ONCE: '4' } });
    const server = closing(createServer((req, res) => res.end()));
    let asked = 0;
    server.on('connection', () => {
      asked += 1;
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    set({ PORT: String(server.address().port) });
    gpu.begins = 'IN_PROGRESS';
    const child = begin('songs.json', '--out', 'a');
    for (let i = 0; i < 3; i += 1) {
      await until(`song ${i + 1} at the GPU`, () => gpu.runs[i]?.asked > 5);
      assert.equal(gpu.runs.length, i + 1);
      if (!i) assert.equal(getPriority(child.pid), Math.max(getPriority(), constants.priority.PRIORITY_BELOW_NORMAL));
      gpu.runs[i].status = 'COMPLETED';
    }
    assert.equal(await child.ended, 0, child.said);
    assert.equal(asked, 0);
    assert.ok(existsSync(at('a', 'report.txt')));
  });

  it('a run that somebody has put behind everything else begins, too', async () => {
    const { stdout } = await runCommand('nice', ['-n', '19', process.execPath, CLI, '--help']);
    assert.match(stdout, /^Songs to Strudel code/);
  });

  it('the list that comes with the program runs as it is', { skip: skipEngine }, async () => {
    const { begin, run } = await world({
      env: { TRANSCRIBER: 'mock', CODEGEN: 'm2s+polish', DATA_GEN_DIR: dataGenDir },
    });
    const child = begin(EXAMPLES, '--out', 'a');
    assert.equal(await child.ended, 0, child.said);
    assert.deepEqual(
      run('a').rows.map((row) => [row.id, row.cleanUp]),
      [
        ['open-window', 'same'],
        ['fur-elise', 'same'],
      ],
    );
  });
});

describe('two runs next to each other', () => {
  const row = (id, more) => ({
    id,
    status: 'done',
    error: null,
    model: 'm',
    tempo: 120,
    heard: 50,
    written: 48,
    codegen: 'm2s',
    cleanUp: null,
    letters: 300,
    listening: 9,
    writing: 1,
    seconds: {},
    usd: 0.01,
    ...more,
  });
  /** A run as readRun() gives it. `songs`: id -> {what is another way than in row()} */
  const run = (name, songs, { asked = {}, code = {}, heard = {}, ...more } = {}) => ({
    name,
    run: {
      begunAt: '2026-12-31T10:00:00.000Z',
      version: 'v1',
      listening: { transcriber: 'runpod', model: 'auto' },
      writing: { codegen: 'm2s' },
      notesOf: null,
      locked: false,
      leftOut: 0,
      limitUsd: 1,
      spentUsd: 0.05,
      songs: Object.keys(songs).map((id) => ({ id, file: `${id}.mp3`, audio: id, start: 0, length: 10, ...asked[id] })),
      ...more,
    },
    rows: Object.entries(songs)
      .filter(([, how]) => how)
      .map(([id, how]) => row(id, how)),
    code: (id) => code[id] ?? `code of ${id}`,
    notes: (id) => ({ events: heard[id] ?? [id] }),
  });
  const lineOf = (text, name) =>
    text
      .split('\n')
      .find((line) => line.startsWith(name))
      ?.split(/\s{2,}/);

  it('say what has changed, song by song and all in all', () => {
    const a = run('a', { x: {}, y: {}, z: {}, w: {} });
    const b = run(
      'b',
      {
        x: { written: 50, letters: 280, usd: 0.002 },
        y: { written: 47, writing: 1.04 },
        z: {},
        w: { error: 'codegen_failed', written: null },
      },
      { version: 'v2', code: { x: 'another', y: 'another' } },
    );
    const text = compare(a, b);
    assert.match(text, /What is different: version: v1 → v2\./);
    assert.match(text, /^4 songs in both\.$/m);
    assert.deepEqual(lineOf(text, 'x'), ['x', 'other', '48 → 50', '300 → 280', '0.01 → 0.002', 'none']);
    assert.deepEqual(
      lineOf(text, 'z'),
      ['z', 'same', '48', '300', '0.01', 'none'],
      'no column for what nobody has changed',
    );
    assert.deepEqual(lineOf(text, 'w').slice(-1), ['none → failed: codegen_failed']);
    assert.deepEqual(
      lineOf(text, 'notes written'),
      ['notes written', '48', '48.3', '1', '1', '1'],
      'less, the same, more',
    );
    assert.deepEqual(lineOf(text, 'letters '), ['letters', '300', '293.3', '1', '2', '0']);
    assert.deepEqual(
      lineOf(text, 's writing').slice(-3),
      ['0', '3', '0'],
      'less than the digits that are shown is no difference',
    );
    assert.match(text, /letter by letter: 1 of 3\./);
    assert.match(text, /Failed only in a: none\. Only in b: w\. In both: none\./);
    assert.ok(!text.includes('other notes'));
  });

  it('have only those songs that are the same recording, and the others are named with the reason', () => {
    const a = run('a', { x: {}, old: {}, cut: {}, other: {}, later: {} });
    const b = run(
      'b',
      { x: {}, new: {}, cut: {}, other: {}, later: null },
      { asked: { cut: { start: 3 }, other: { audio: 'another' }, x: { tempo: 90 } }, heard: { x: ['more'] } },
    );
    const text = compare(a, b);
    assert.match(
      text,
      /^1 song in both\. Not compared: old \(only in a\), cut \(another recording or part\), other \(another recording or part\), later \(no turn yet\), new \(only in b\)\.$/m,
    );
    assert.deepEqual(text.split('\n').filter((line) => /^(x|old|cut|other|later|new) /.test(line)).length, 1);
    assert.match(text, /heard other notes in: x\./);
    assert.match(text, /Another tempo or wish was typed for: x\./);
  });

  it('can have nothing in common', () => {
    assert.match(compare(run('a', { x: {} }), run('b', { y: {} })), /^0 songs in both/m);
  });

  it('a report counts the errors and the songs that had no turn', () => {
    const text = report(run('a', { x: {}, y: { error: 'gpu_timeout' }, z: { error: 'gpu_timeout' }, w: null }));
    assert.match(
      text,
      /1 converted, 2 failed \(2 gpu_timeout\), 1 had no turn yet\. Cost: about \$0\.05, the limit is \$1\./,
    );
  });
});
