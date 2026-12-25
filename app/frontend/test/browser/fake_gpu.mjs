// fake_gpu.mjs — a stand-in for the RunPod endpoint, so the browser tests never
// touch a GPU (and cost nothing). Point the backend at it with
// TRANSCRIBER=runpod RUNPOD_BASE_URL=http://127.0.0.1:9099.
//
// How long it pretends to work is read from <out>/gpu_polls before every
// answer, so one run can be slow (reload during "transcribing") and the next
// fast. What it "hears" is read from <out>/gpu_notes.json, if there is one: a
// song of its own. With a word such as FAILED or TIMED_OUT in <out>/gpu_breaks
// it breaks off instead. The steps {hears} and {breaks} in drive.mjs write
// these two files.
// Environment: OUT_DIR (default: ./out next to this file), PORT.
import { createServer } from 'node:http';
import { readFileSync, appendFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const here = new URL('.', import.meta.url).pathname;
const OUT_PATH = resolve(process.env.OUT_DIR ?? join(here, 'out'));
mkdirSync(OUT_PATH, { recursive: true });
const log = (line) => {
  const s = `${new Date().toISOString()} ${line}\n`;
  appendFileSync(join(OUT_PATH, 'gpu.log'), s);
  process.stdout.write(s);
};

const told = (file) => {
  try {
    return readFileSync(join(OUT_PATH, file), 'utf8').trim();
  } catch {
    return '';
  }
};
const pollsWanted = () => Number.parseInt(told('gpu_polls'), 10) || 0;

// The notes this fake hears without such a file: four bass notes and four drums, a tidy 120 BPM.
const FOUR_NOTES = {
  events: [
    { onset_s: 0.0, offset_s: 0.5, pitch: 57, velocity: 96, program: 38, is_drum: false },
    { onset_s: 0.5, offset_s: 1.0, pitch: 60, velocity: 96, program: 38, is_drum: false },
    { onset_s: 1.0, offset_s: 1.5, pitch: 64, velocity: 96, program: 38, is_drum: false },
    { onset_s: 1.5, offset_s: 2.0, pitch: 67, velocity: 96, program: 38, is_drum: false },
    { onset_s: 0.0, offset_s: 0.1, pitch: 36, velocity: 100, program: 128, is_drum: true },
    { onset_s: 0.5, offset_s: 0.6, pitch: 42, velocity: 100, program: 128, is_drum: true },
    { onset_s: 1.0, offset_s: 1.1, pitch: 38, velocity: 100, program: 128, is_drum: true },
    { onset_s: 1.5, offset_s: 1.6, pitch: 42, velocity: 100, program: 128, is_drum: true },
  ],
  tempo_bpm: 120,
  beats_s: [0, 0.5, 1, 1.5],
  downbeats_s: [0],
  model_version: 'fake-step2',
  timings: { infer_s: 0.1, device: 'none' },
};

const heard = () => ({ ...FOUR_NOTES, ...JSON.parse(told('gpu_notes.json') || '{}') });

/** The loudest sample of the snippet the backend sent, in dBFS. */
const levelOf = (body) => {
  try {
    const wav = Buffer.from(JSON.parse(body).input.audio_b64, 'base64');
    let peak = 0;
    for (let i = 44; i + 1 < wav.length; i += 2) peak = Math.max(peak, Math.abs(wav.readInt16LE(i)));
    return peak ? `${(20 * Math.log10(peak / 32767)).toFixed(1)} dBFS` : 'silent';
  } catch {
    return 'unreadable';
  }
};

const jobs = new Map(); // id -> polls so far

const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const send = (payload) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(payload));
  };
  if (req.url.endsWith('/run')) {
    const id = `fake-${jobs.size + 1}`;
    jobs.set(id, 0);
    log(`run -> ${id}, snippet peaks at ${levelOf(Buffer.concat(chunks))} (will report IN_PROGRESS ${pollsWanted()} times)`);
    return send({ id, status: 'IN_QUEUE' });
  }
  if (req.url.includes('/status/')) {
    const id = req.url.split('/status/')[1];
    const seen = (jobs.get(id) ?? 0) + 1;
    jobs.set(id, seen);
    if (seen <= pollsWanted()) {
      log(`status ${id} #${seen}: IN_PROGRESS`);
      return send({ status: 'IN_PROGRESS' });
    }
    const breaks = told('gpu_breaks');
    if (breaks) {
      log(`status ${id} #${seen}: ${breaks}`);
      return send({ status: breaks, error: 'the fake GPU was told to break off' });
    }
    log(`status ${id} #${seen}: COMPLETED`);
    return send({ status: 'COMPLETED', output: heard() });
  }
  log(`other ${req.url}`);
  return send({ status: 'CANCELLED' });
});

const port = Number(process.env.PORT ?? 9099);
server.listen(port, '127.0.0.1', () => log(`fake gpu listening on ${port}`));
