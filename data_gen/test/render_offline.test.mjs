// The WAV and the labels of a song have to say the same: what the player cannot play,
// it has to name. Runs without the internet: a small bank of sounds is served here.
//   npm test
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('..', import.meta.url));
const SR = 16000;
const dir = mkdtempSync(join(tmpdir(), 'render-'));
let server, bank;

/** A mono WAV: `seconds` of a tone that dies away, or of silence. */
function wav(seconds, volume) {
  const n = Math.round(seconds * SR), data = Buffer.alloc(44 + 2 * n);
  data.write('RIFF', 0); data.writeUInt32LE(36 + 2 * n, 4); data.write('WAVEfmt ', 8); data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22); data.writeUInt32LE(SR, 24); data.writeUInt32LE(2 * SR, 28);
  data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34); data.write('data', 36); data.writeUInt32LE(2 * n, 40);
  for (let i = 0; i < n; i++) data.writeInt16LE(Math.round(volume * 32000 * Math.sin(i / 4) * (1 - i / n)), 44 + 2 * i);
  return data;
}

before(async () => {
  const files = { '/hit.wav': wav(0.05, 1), '/long.wav': wav(1, 1), '/empty.wav': wav(0.2, 0) };
  server = createServer((req, res) => {
    if (req.url === '/bank.json') return res.end(JSON.stringify({ _base: `http://${req.headers.host}/`, hit: 'hit.wav', long: 'long.wav', empty: 'empty.wav', gone: 'gone.wav' }));
    res.statusCode = files[req.url] ? 200 : 404;
    res.end(files[req.url] ?? 'not here');
  });
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  bank = `http://127.0.0.1:${server.address().port}/bank.json`;
});
after(() => {
  server.close();
  rmSync(dir, { recursive: true });
});

const run = (script, args) =>
  new Promise((done) => execFile(process.execPath, [join(HERE, script), ...args], { cwd: HERE }, (error, stdout, stderr) => done({ exit: error?.code ?? 0, stdout, stderr })));

let songs = 0;
async function play(code, cycles = 1) {
  const name = join(dir, String(songs++)), common = ['--code', code, '--cycles', String(cycles)];
  const labels = await run('extract_labels.mjs', [...common, '--out', `${name}.labels.json`]);
  assert.equal(labels.exit, 0, labels.stderr);
  const audio = await run('render_offline.mjs', [...common, '--sr', String(SR), '--ch', '1', '--tail', '0.5', '--samples', bank, '--out', `${name}.wav`, '--report', `${name}.json`]);
  const pcm = readFileSync(`${name}.wav`), json = (file) => JSON.parse(readFileSync(file, 'utf8'));
  /** The loudest sample in the first 40 ms after `t`. */
  const at = (t) => {
    let peak = 0;
    for (let i = Math.round(t * SR); i < (t + 0.04) * SR; i++) peak = Math.max(peak, Math.abs(pcm.readInt16LE(44 + 2 * i)) / 32768);
    return peak;
  };
  return { ...audio, labels: json(`${name}.labels.json`), report: json(`${name}.json`), at };
}

test('synths, samples and everything that needs a worklet can be heard', async () => {
  const song = await play(`note("c3").s("<sawtooth supersaw pulse hit>")
    .stack(note("~ c3").s("sawtooth").distort("<1 0 0 0>").crush("<16 4 16 16>").coarse("<1 1 3 1>").shape("<0 0 0 .5>"))`, 4);
  assert.equal(song.exit, 0, song.stderr);
  assert.deepEqual(song.report.left_out, []);
  assert.equal(song.report.events, 8);
  for (const { t, s } of song.labels.events) assert.ok(song.at(t) > 0.02, `${s} at ${t} s is silent`);
});

test('what is missing is named, with the number that its label has', async () => {
  const song = await play(`stack(
    s("hit ~ ~ ~ ~ ~ ~ ~"), note("~ c3 ~ ~ ~ ~ ~ ~").s("nobody"), note("~ ~ c3 ~ ~ ~ ~ ~").s("gone"), note("~ ~ ~ c3 ~ ~ ~ ~").s("empty"),
    note("~ ~ ~ ~ c3 ~ ~ ~").s("sawtooth").gain(0), note("~ ~ ~ ~ ~ c3 ~ ~").s(pure('-')), note("~ ~ ~ ~ ~ ~ c3 ~").s("long").speed(0), note("~ ~ ~ ~ ~ ~ ~ c3").s("sawtooth"))`);
  assert.equal(song.exit, 3, song.stderr);
  assert.equal(song.report.events, 8);
  const missing = new Map(song.report.left_out.map((x) => [x.i, x]));
  assert.deepEqual([...missing.values()].map((x) => x.s), ['nobody', 'gone', 'empty', 'sawtooth', '-', 'long']);
  for (const label of song.labels.events) {
    assert.equal(song.at(label.t) > 0.02, !missing.has(label.i), `${label.s} at ${label.t} s`);
    if (missing.has(label.i)) assert.equal(missing.get(label.i).t, label.t);
  }
  assert.match(song.stderr, /6 of 8 notes are missing: .*1x nobody/);
});

test('a sound with an effect that fails is silent as a whole', async () => {
  const song = await play('stack(note("c3 ~ ~ ~").s("sawtooth").ir("nobody").room(1), note("~ ~ c3 ~").s("sawtooth"))');
  assert.equal(song.exit, 3, song.stderr);
  assert.deepEqual(song.report.left_out.map((x) => x.i), [0]);
  assert.ok(song.at(0) < 0.001);
  assert.ok(song.at(1) > 0.02);
});

test('`cut` stops only the sound before, also when the voices of a stack come one after the other', async () => {
  const song = await play('s("[hit hit hit hit, ~ ~ ~ [~ hit]]").cut(1)');
  assert.equal(song.exit, 0, song.stderr);
  for (const { t } of song.labels.events) assert.ok(song.at(t) > 0.02, `the hit at ${t} s is silent`);
});

test('every note of a song with more than 128 of them, in the tempo of the song', async () => {
  const song = await play('setcpm(15)\nstack(s("hit*40"), note("c3*40").s("sawtooth"), note("e3*40").s("triangle"), note("g3*40").s("square"))');
  assert.equal(song.exit, 0, song.stderr);
  assert.equal(song.report.cps, 0.25);
  assert.equal(song.labels.duration_s, 4);
  assert.equal(song.report.events, 160);
  for (const { t } of song.labels.events) assert.ok(song.at(t) > 0.02, `silent at ${t} s`);
});

test('a song without any sound', async () => {
  const song = await play('note("c3 e3").s("nobody")');
  assert.equal(song.exit, 2);
  assert.equal(song.report.left_out.length, 2);
});
