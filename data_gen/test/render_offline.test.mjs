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
import gm from '@strudel/soundfonts/gm.mjs';

const HERE = fileURLToPath(new URL('..', import.meta.url));
const SR = 16000;
const dir = mkdtempSync(join(tmpdir(), 'render-'));
let server, bank;

/** A mono WAV: `seconds` of a tone that dies away, or of silence. */
function wav(seconds, volume, hz = 640) {
  const n = Math.round(seconds * SR), data = Buffer.alloc(44 + 2 * n);
  data.write('RIFF', 0); data.writeUInt32LE(36 + 2 * n, 4); data.write('WAVEfmt ', 8); data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22); data.writeUInt32LE(SR, 24); data.writeUInt32LE(2 * SR, 28);
  data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34); data.write('data', 36); data.writeUInt32LE(2 * n, 40);
  for (let i = 0; i < n; i++) data.writeInt16LE(Math.round(volume * 32000 * Math.sin((2 * Math.PI * hz * i) / SR) * (1 - i / n)), 44 + 2 * i);
  return data;
}

/** The same with four more bytes about the format, as the recorders of VCSL have them. */
function wordy(wav) {
  wav.writeUInt32LE(20, 16);
  return Buffer.concat([wav.subarray(0, 36), Buffer.alloc(4), wav.subarray(36)]);
}

const files = { '/hit.wav': wordy(wav(0.05, 1)), '/long.wav': wav(1, 1), '/a4.wav': wav(1, 1, 440), '/empty.wav': wav(0.2, 0) };
const names = { hit: 'hit.wav', long: 'long.wav', empty: 'empty.wav', gone: 'gone.wav', kawai: { a4: 'a4.wav' }, kalimba3: { a4: 'a4.wav' } };
async function serve() {
  const server = createServer((req, res) => {
    if (req.url === '/bank.json') return res.end(JSON.stringify({ _base: `http://${req.headers.host}/`, ...names }));
    if (req.url === '/own.json') return res.end(JSON.stringify({ _base: `http://${req.headers.host}/`, mine: 'long.wav' }));
    res.statusCode = files[req.url] ? 200 : 404;
    res.end(files[req.url] ?? 'not here');
  });
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  return [server, `http://127.0.0.1:${server.address().port}/bank.json`];
}
before(async () => {
  [server, bank] = await serve();
});
after(() => {
  server.close();
  rmSync(dir, { recursive: true });
});

const run = (script, args, nodeArgs = []) =>
  new Promise((done) => execFile(process.execPath, [...nodeArgs, join(HERE, script), ...args], { cwd: HERE }, (error, stdout, stderr) => done({ exit: error?.code ?? 0, stdout, stderr })));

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
  /** The pitch of a plain tone from 30 to 230 ms after `t`: how often it goes up through zero. */
  const hz = (t) => {
    let ups = 0;
    const sample = (i) => pcm.readInt16LE(44 + 2 * i);
    for (let i = Math.round((t + 0.03) * SR); i < (t + 0.23) * SR; i++) ups += sample(i - 1) < 0 && sample(i) >= 0;
    return ups / 0.2;
  };
  return { ...audio, labels: json(`${name}.labels.json`), report: json(`${name}.json`), at, hz };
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

test('a song brings its own sounds, and when they are gone its notes are named', async () => {
  const own = bank.replace('bank', 'own');
  const song = await play(`samples('${own}'); samples('${own}.gone'); s("hit mine theirs ~")`);
  assert.equal(song.exit, 3, song.stderr);
  assert.deepEqual(song.report.left_out.map((x) => x.s), ['theirs']);
  assert.ok(song.at(0.5) > 0.02);
  assert.match(song.stderr, /sounds of the song itself are gone/);
});

test('a fast song gets more cycles: at least so many seconds', async () => {
  const labels = async (code, ...more) => {
    const out = join(dir, 'seconds.json');
    await run('extract_labels.mjs', ['--code', code, '--out', out, ...more]);
    const { cycles, duration_s, n_events } = JSON.parse(readFileSync(out, 'utf8'));
    return [cycles, duration_s, n_events];
  };
  assert.deepEqual(await labels('setcps(4); s("hit")'), [8, 2, 8]);
  assert.deepEqual(await labels('setcps(4); s("hit")', '--seconds', '16'), [64, 16, 64]);
  assert.deepEqual(await labels('setcps(0.25); s("hit")', '--seconds', '16'), [8, 32, 8]);
});

test('a song without any sound', async () => {
  const song = await play('note("c3 e3").s("nobody")');
  assert.equal(song.exit, 2);
  assert.equal(song.report.left_out.length, 2);
});

test('the pitch of a label is the pitch that sounds, and a sound without a known pitch has none', async () => {
  const song = await play(`stack(
    s("sine ~ ~ ~ ~ ~ ~ ~"), note("~ a4 ~ ~ ~ ~ ~ ~").s("sine"), note("~ ~ c3 ~ ~ ~ ~ ~").freq(660).s("sine"), note("~ ~ ~ 69 ~ ~ ~ ~"),
    note("~ ~ ~ ~ a5 ~ ~ ~").s("kawai"), s("~ ~ ~ ~ ~ kalimba3 ~ ~"), note("~ ~ ~ ~ ~ ~ c3 ~").s("long"), note("~ ~ ~ ~ ~ ~ ~ Gm7").s("sine")).clip(1)`);
  const pitch = song.labels.events.map((e) => e.pitch);
  assert.deepEqual(pitch, [36, 69, 76, 69, 81, 36, undefined, undefined]);
  assert.deepEqual(song.labels.events.map((e) => e.kind), [...Array(6).fill('pitched'), 'sample', 'sample']);
  song.labels.events.slice(0, 6).forEach(({ t, s }, k) => {
    const expected = 440 * 2 ** ((pitch[k] - 69) / 12);
    assert.ok(Math.abs(song.hz(t) - expected) < 8, `${s} sounds at ${song.hz(t)} Hz, the label says ${expected.toFixed(0)}`);
  });
  assert.deepEqual(song.report.left_out.map((x) => x.i), [7]); // "Gm7" is no note, and the song goes on
});

test('a drum keeps its label when its name says the machine', async () => {
  const out = join(dir, 'drums.json');
  const said = await run('extract_labels.mjs', ['--code', 's("bd linndrum_bd RolandTR707_cr:1 gm_reverse_cymbal")', '--cycles', '1', '--out', out]);
  assert.equal(said.exit, 0, said.stderr);
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')).events.map((e) => [e.kind, e.drum]), [['drum', 'bd'], ['drum', 'bd'], ['drum', 'cr'], ['sample', undefined]]);
});

test('the table of instruments knows every instrument that `gm_` can name', () => {
  const { recorded } = JSON.parse(readFileSync(join(HERE, 'instruments.json'), 'utf8'));
  for (const [name, [first]] of Object.entries(gm)) {
    const program = Number(first.slice(0, 3)); // "0680_JCLive_sf2_file"
    if (program < 96) assert.equal(recorded[name], program, name);
    else assert.equal(name in recorded, program < 115, name); // wood blocks, birds and gunshots have no pitch
  }
});

test('the usual banks have the instruments of General MIDI, and the file of an instrument is never run as code', async () => {
  // The internet of this test: every list of sounds is empty, every instrument is this file.
  const playWith = (file) => {
    const internet = `const { fetch } = globalThis;
      globalThis.fetch = async (url) => (url.startsWith('http') ? new Response(url.includes('webaudiofontdata') ? ${JSON.stringify(file)} : '{}') : fetch(url));`;
    const args = ['--code', 'note("a4").s("gm_oboe")', '--cycles', '1', '--out', join(dir, 'gm.wav')];
    return run('render_offline.mjs', args, ['--import', `data:text/javascript,${encodeURIComponent(internet)}`]);
  };
  const recording = wav(1, 1, 440).toString('base64');
  const good = await playWith(`var _tone={zones:[{originalPitch:6900,keyRangeLow:0,keyRangeHigh:127,coarseTune:0,fineTune:0,file:'${recording}'}]}`);
  assert.equal(good.exit, 0, good.stderr);
  const bad = await playWith('var _tone={zones:[process.exit(7)]}');
  assert.equal(bad.exit, 2, bad.stderr); // silent, because the only note is missing
});

test('sounds are loaded once with --cache, and a song is given up when they do not come', async () => {
  const [other, address] = await serve();
  const args = (out) => ['--code', 's("hit long")', '--cycles', '1', '--samples', address, '--out', join(dir, out)];
  const cache = ['--cache', join(dir, 'sounds')];
  const first = await run('render_offline.mjs', [...args('first.wav'), ...cache]);
  await new Promise((closed) => other.close(closed));
  const again = await run('render_offline.mjs', [...args('again.wav'), ...cache]);
  assert.deepEqual([first.exit, again.exit], [0, 0], first.stderr + again.stderr);
  assert.ok(readFileSync(join(dir, 'first.wav')).equals(readFileSync(join(dir, 'again.wav'))));
  const without = await run('render_offline.mjs', args('without.wav'));
  assert.equal(without.exit, 1);
  assert.match(without.stderr, /ECONNREFUSED http/);
});
