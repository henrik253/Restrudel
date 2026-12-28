// config.mjs — env-driven configuration. Reads app/backend/.env when present
// (tiny parser; Node's --env-file flag errors when the file is missing).
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { HOLD } from './budget.mjs';
import { parseAllowedOrigins } from './lib/origin.mjs';

const BACKEND_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function loadDotEnv(path) {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (line.trim().startsWith('#')) continue;
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    const [, key, raw] = m;
    if (process.env[key] === undefined) {
      process.env[key] = raw.replace(/^(["'])(.*)\1$/, '$2');
    }
  }
}

const int = (v, fallback) => (v !== undefined && v !== '' ? Number.parseInt(v, 10) : fallback);

/**
 * A limit or a price: a number from 0 on. Anything else ends the start with a
 * sentence. Every comparison with NaN is false, so such a limit would refuse
 * everybody, or nobody, and no one would know why.
 */
function amount(env, name, fallback) {
  const text = (env[name] ?? '').replace(/(^|\s)#.*$/, '').trim();
  if (text === '') return fallback;
  const value = Number(text);
  if (Number.isFinite(value) && value >= 0) return value;
  throw new Error(`${name}=${text} cannot be used. It has to be a number from 0 on, like 5 or 0.25, without a unit.`);
}

/** One of a few words. A wrong one ends the start with a sentence, and not every call later. */
function oneOf(env, name, words, fallback) {
  const word = env[name] || fallback;
  if (words.includes(word)) return word;
  throw new Error(`${name}=${word} cannot be used. It has to be one of: ${words.join(', ')}.`);
}

// `npm run dev` serves the page on another port than the backend
// (app/frontend/src/lib/upload.ts), so the two Vite addresses have to be
// allowed while developing — and only then.
const DEV_ORIGINS = 'http://localhost:5173,http://127.0.0.1:5173';

/**
 * Is this a real server? `deploy/restrudel-backend.service` sets
 * NODE_ENV=production; PRODUCTION=1 in `app/backend/.env` says the same for a
 * server started some other way. Anything else counts as development.
 */
export const isProduction = (env = process.env) =>
  env.NODE_ENV === 'production' || env.PRODUCTION === '1';

/** Build the config from an env map (process.env by default, after .env merge). */
export function loadConfig(env = process.env) {
  if (env === process.env) loadDotEnv(join(BACKEND_ROOT, '.env'));
  const repoRoot = env.REPO_ROOT ?? resolve(BACKEND_ROOT, '..', '..');
  const usdPerDay = amount(env, 'LIMIT_USD_PER_DAY', 1);
  return {
    version: '0.9.0-beta',
    // Only this machine: visitors come through Caddy, which passes on their address
    // (limits.mjs). LISTEN_HOST=0.0.0.0 opens the port to the network.
    host: env.LISTEN_HOST ?? '127.0.0.1',
    port: int(env.PORT, 8787),
    // Which other pages may open the socket and the upload endpoint. The page
    // we serve ourselves always may (Origin host == Host, see lib/origin.mjs),
    // so a real server needs no entry here and gets none by default: the two
    // development addresses are added only outside production. ALLOWED_ORIGINS
    // overrides both ways; empty means "nobody but our own page".
    allowedOrigins: parseAllowedOrigins(
      env.ALLOWED_ORIGINS ?? (isProduction(env) ? '' : DEV_ORIGINS),
    ),
    logLevel: env.LOG_LEVEL ?? 'info',
    // The folder where conversions, uploads and numbers outlive a restart
    // (store.mjs): ours, or the one systemd makes for the service
    // (StateDirectory=). Neither of them: everything stays in memory.
    dataDir: env.DATA_DIR || env.STATE_DIRECTORY?.split(':')[0] || null,
    // How long the numbers of `npm run stats` stay. They hold nothing of a visitor.
    // The limit for a month counts them after a restart, so 31 days are the least.
    numbersTtlMs: Math.max(31, amount(env, 'KEEP_NUMBERS_DAYS', 90)) * 24 * 60 * 60 * 1000,
    transcriber: env.TRANSCRIBER ?? 'mock',
    mockDelayMs: int(env.MOCK_DELAY_MS, 0),
    // m2s+polish | m2s | llm — per-job overridable from the client.
    defaultCodegen: env.CODEGEN ?? 'm2s+polish',
    llm: {
      provider: env.LLM_PROVIDER ?? 'auto', // auto | fake
      model: env.LLM_MODEL ?? 'claude-haiku-5-5',
      // How much it thinks before it answers. Only sent to a model that knows it.
      effort: oneOf(env, 'LLM_EFFORT', ['low', 'medium', 'high', 'xhigh', 'max'], 'low'),
      apiKey: env.ANTHROPIC_API_KEY,
      timeoutMs: int(env.LLM_TIMEOUT_MS, 60_000), // of one call
      pauseMs: 1000, // before a call that failed at once is made again
      maxAttempts: 3,
      // So many answers of the fake one change a note (client.mjs).
      fakeDamage: int(env.LLM_FAKE_DAMAGE, 0),
    },
    runpod: {
      apiKey: env.RUNPOD_API_KEY,
      endpointId: env.RUNPOD_ENDPOINT_ID,
      // Which checkpoint the GPU worker loads. A directory name on the RunPod
      // network volume — swapping models is this env var, not a code change.
      // Unset lets the worker use its own default.
      modelVersion: env.RUNPOD_MODEL_VERSION,
      // The released base YourMT3+ checkpoint, for the debug model override
      // (model: 'base') and the genre classifier's classical/acoustic route.
      // Must exist as a directory on the network volume.
      baseModelVersion: env.RUNPOD_BASE_MODEL_VERSION ?? 'base-2024',
      // 'auto' engages the worker's genre classifier (A10). Set 0 only while
      // the deployed worker image predates the router — 'auto' then means the
      // fine-tuned default, as before.
      classifierEnabled: (env.RUNPOD_CLASSIFIER ?? '1') !== '0',
      baseUrl: env.RUNPOD_BASE_URL ?? 'https://api.runpod.ai/v2',
      pollIntervalMs: int(env.RUNPOD_POLL_INTERVAL_MS, 1500),
      // Generous: a cold start pulls the image and loads a 759 MB checkpoint.
      maxWaitMs: int(env.RUNPOD_MAX_WAIT_MS, 5 * 60_000),
      // One status request may hang this long before we drop it and ask again;
      // it is also the slowest the retry backoff gets. A failed request is
      // ridden out until maxWaitMs is spent, not reported as a dead job.
      requestTimeoutMs: int(env.RUNPOD_REQUEST_TIMEOUT_MS, 10_000),
      // The submit carries the audio, so it gets its own limit.
      submitTimeoutMs: int(env.RUNPOD_SUBMIT_TIMEOUT_MS, 60_000),
      // What an hour of the endpoint's GPU costs, for the estimate in the numbers.
      usdPerHour: amount(env, 'GPU_USD_PER_HOUR', 0.75),
    },
    m2s: {
      // Pinned submodule (GPL-3.0) invoked as a subprocess — see codegen/m2s.mjs.
      dir: env.M2S_DIR ?? join(repoRoot, 'vendor', 'MIDI-To-Strudel'),
      // The tool defaults to 64 steps/bar, which is unreadable for a 3–10 s
      // snippet; 16 keeps a bar on one line and still resolves 16th notes.
      notesPerBar: int(env.M2S_NOTES_PER_BAR, 16),
      tabSize: int(env.M2S_TAB_SIZE, 2),
      guessInstrument: (env.M2S_GUESS_INSTRUMENT ?? '1') !== '0',
      timeoutMs: int(env.M2S_TIMEOUT_MS, 60_000),
    },
    repoRoot,
    examples: {
      // The songs that the page offers (examples.mjs). The page is built from the same list.
      list: env.EXAMPLES_LIST ?? join(repoRoot, 'app', 'frontend', 'src', 'examples.json'),
      dir: env.EXAMPLES_DIR ?? join(repoRoot, 'app', 'frontend', 'public', 'examples'),
    },
    dataGenDir: env.DATA_GEN_DIR ?? join(repoRoot, 'data_gen'),
    pythonBin: env.PYTHON_BIN ?? join(repoRoot, '.venv', 'bin', 'python'),
    uploads: {
      // A8: the full track is uploaded once and cut server-side per selection.
      dir: env.UPLOAD_DIR || undefined, // default: <dataDir>/uploads, without one <tmp>/restrudel-uploads
      maxBytes: int(env.MAX_UPLOAD_BYTES, 60 * 1024 * 1024), // ~60 min of mp3
      ttlMs: int(env.UPLOAD_TTL_MS, 60 * 60 * 1000),
      maxDurationSec: int(env.MAX_UPLOAD_SECONDS, 30 * 60),
      ffmpegBin: env.FFMPEG_BIN ?? 'ffmpeg',
      ffprobeBin: env.FFPROBE_BIN ?? 'ffprobe',
    },
    jobTtlMs: int(env.JOB_TTL_MS, 60 * 60 * 1000),
    validateTimeoutMs: int(env.VALIDATE_TIMEOUT_MS, 30_000),
    // The same for a change in words (codegen/edit.mjs), which checks more often.
    changeCheckTimeoutMs: int(env.CHANGE_CHECK_TIMEOUT_MS, 10_000),
    limits: {
      maxPayloadBytes: 1024 * 1024, // ws frame cap; connection dies above this
      maxWavBytes: int(env.MAX_WAV_BYTES, 700_000), // 10 s @ 16 kHz mono PCM16 = ~320 KB
      minSnippetSec: 3,
      maxSnippetSec: 10,
      snippetToleranceSec: 0.05,
      maxPromptChars: 2000,
      maxCodeChars: 20_000, // code that a visitor wants changed; the converter writes about 1000
      // How much may be used, see limits.mjs. LIMITS=off is for development.
      enabled: env.LIMITS !== 'off',
      conversionsPerHour: amount(env, 'LIMIT_CONVERSIONS_PER_HOUR', 20), // one visitor
      regenerationsPerHour: amount(env, 'LIMIT_REGENERATIONS_PER_HOUR', 40), // one visitor
      uploadsPerHour: amount(env, 'LIMIT_UPLOADS_PER_HOUR', 30), // one visitor
      examplesPerHour: amount(env, 'LIMIT_EXAMPLES_PER_HOUR', 200), // one visitor; they cost nothing, but take some room
      conversionsPerDay: amount(env, 'LIMIT_CONVERSIONS_PER_DAY', 300), // all visitors
      regenerationsPerDay: amount(env, 'LIMIT_REGENERATIONS_PER_DAY', 600), // all visitors
      // And how much money, see budget.mjs. 0: only what costs nothing, the examples that are ready.
      usdPerDay, // all visitors
      usdPerMonth: amount(env, 'LIMIT_USD_PER_MONTH', 10), // all visitors
      // One visitor, in a day: a quarter of it, but never less than one conversion needs.
      usdPerVisitor: amount(env, 'LIMIT_USD_PER_VISITOR', Math.max(usdPerDay / 4, HOLD.conversion)),
      runningJobsPerVisitor: 3,
      runningJobs: 8, // transcribed one after the other: more would only wait
      openedExamples: 1000, // of all visitors, at the same time
      parallelUploads: 4, // each is held in memory until it is complete
      storedUploadBytes: 2 * 1024 ** 3,
    },
  };
}

/** For a program that somebody starts: a wrong setting ends it with one sentence, not with a stack trace. */
export function configOrExit() {
  try {
    return loadConfig();
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
