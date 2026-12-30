// fake_gpu.mjs — a stand-in for the RunPod endpoint, so the browser tests never
// touch a GPU (and cost nothing). Point the backend at it with
// TRANSCRIBER=runpod RUNPOD_BASE_URL=http://127.0.0.1:9099.
//
// It also stands in for the language model (ANTHROPIC_BASE_URL is the same
// address, ANTHROPIC_API_KEY any word): the server asks it with the real SDK.
// Asked to clean a code up it gives it back with other sounds, or, when it was
// told to, with a note that is wrong. Asked for a change it answers what stands
// in <out>/llm.json, see the step {llm}.
//
// How long it pretends to work is read from <out>/gpu_polls before every
// answer, so one run can be slow (reload during "transcribing") and the next
// fast. What it "hears" is read from <out>/gpu_notes.json, if there is one: a
// song of its own. With a word such as FAILED or TIMED_OUT in <out>/gpu_breaks
// it breaks off instead. While there is <out>/gpu_away, it does not answer about
// what it had before that; whatever comes later it does as always. The steps
// {hears}, {breaks} and {away} in drive.mjs write these files.
// Environment: OUT_DIR (default: ./out next to this file), PORT.
import { createServer } from 'node:http';
import { readFileSync, appendFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { fakeAnswer } from '../../../backend/src/llm/client.mjs';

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

/** What the language model says: [HTTP status, body]. */
async function write({ model, messages }) {
  const { answer, wait = 0, writes = 0, breaks, damage = 0 } = JSON.parse(told('llm.json') || '{}');
  const question = messages[0].content;
  const wish = /<wish>\n([\s\S]*?)\n<\/wish>/.exec(question)?.[1];
  const style = /^User guidance.*\n(.*)/m.exec(question)?.[1];
  log(`language model: ${
    wish
      ? `the wish "${wish}"${question.includes('<marked>') ? ', about a marked piece' : ''}`
      : `write code${style ? `, "${style}"` : ''}${question.includes('Your answer was') ? ', corrected' : ''}`
  }`);
  await new Promise((go) => setTimeout(go, wish ? wait : writes));
  if (wish && breaks) {
    return [breaks, { type: 'error', error: { type: 'invalid_request_error', message: 'told to break off' } }];
  }
  const text = wish ? (answer ?? 'I cannot do that.') : `\`\`\`js\n${fakeAnswer(question, damage)}\n\`\`\``;
  return [200, {
    id: 'msg_fake', type: 'message', role: 'assistant', model, content: [{ type: 'text', text }],
    stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1000, output_tokens: 100 },
  }];
}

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
const early = new Set(); // what it had before it went away

const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const send = (payload, status = 200) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(payload));
  };
  if (req.url.startsWith('/v1/messages')) {
    const [status, message] = await write(JSON.parse(Buffer.concat(chunks)));
    return send(message, status);
  }
  if (req.url.endsWith('/run')) {
    const id = `fake-${jobs.size + 1}`;
    jobs.set(id, 0);
    if (!told('gpu_away')) early.add(id);
    log(`run -> ${id}, snippet peaks at ${levelOf(Buffer.concat(chunks))} (will report IN_PROGRESS ${pollsWanted()} times)`);
    return send({ id, status: 'IN_QUEUE' });
  }
  if (req.url.includes('/status/')) {
    const id = req.url.split('/status/')[1];
    if (told('gpu_away') && early.has(id)) {
      log(`status ${id}: no answer`);
      return send({ error: 'told to be away' }, 503);
    }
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
