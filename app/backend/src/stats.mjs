// stats.mjs — `npm run stats`: what the server has measured, as tables.
//
//   npm run stats                      the last 7 days
//   npm run stats -- --days 30         … or any other number of days
//   npm run stats -- --dir FOLDER      … of another data folder
//
// Reads next to a running server and changes nothing. What a row is: store.mjs.
import { parseArgs } from 'node:util';

import { Budget, inDollars } from './budget.mjs';
import { configOrExit } from './config.mjs';
import { readCosts, readSteps } from './store.mjs';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Where the service keeps it: StateDirectory= in deploy/restrudel-backend.service. */
const SERVICE_DIR = '/var/lib/restrudel';

/** The parts of a conversion, in their order. A rewrite has only the last three, a change in words the last two. */
const PARTS = ['cut', 'queue', 'transcribe', 'convert', 'llm', 'check'];
const COSTS_MONEY = new Set(['transcribe', 'llm']);
/** Broken off on purpose, by the visitor or by a restart: neither a failure nor a time to learn from. */
const BROKEN_OFF = new Set(['cancelled', 'server_stops']);

const worked = (row) => row.error === null;
const failed = (row) => !worked(row) && !BROKEN_OFF.has(row.error);
const count = (rows, which) => rows.filter(which).length;

/** The smallest value that this share of all values does not exceed. */
function percentile(values, share) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(share * sorted.length) - 1];
}

const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const time = (ms) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
const spread = (values) => (values.length ? [time(percentile(values, 0.5)), time(percentile(values, 0.9))] : ['', '']);
const cost = (rows) => {
  const usd = rows.reduce((sum, r) => sum + (r.usd_estimate ?? 0), 0);
  return usd ? `$${usd.toFixed(4)}` : '';
};

/** Columns under each other: the first one starts on the left, the others end on the right. */
function table(rows) {
  const widths = rows[0].map((_, i) => Math.max(...rows.map((row) => String(row[i]).length)));
  return rows.map((row) => row.map((cell, i) => (i === 0
    ? String(cell).padEnd(widths[i])
    : String(cell).padStart(widths[i]))).join('  ').trimEnd()).join('\n');
}

/** How a clean-up can end (codegen/polish.mjs), the best first. */
const ENDINGS = ['same', 'repaired', 'notes_changed', 'not_valid', 'cut_off', 'refused', 'unavailable'];

/**
 * How the clean-up of one conversion has ended, in one of these words; null when there was
 * none, or it was broken off. The rows say it: what its last call did, and the check after it.
 */
function endingOf(rows) {
  const calls = rows.filter((r) => r.step === 'llm');
  const last = calls.at(-1);
  if (!last || !rows.some((r) => r.step === 'convert')) return null; // without `convert` an AI has written it all
  if (rows.some((r) => BROKEN_OFF.has(r.error))) return null;
  const checks = rows.filter((r) => r.step === 'check' && r.id > calls[0].id);
  const check = checks.filter((r) => r.id > last.id).at(-1);
  if (last.error) return 'unavailable';
  if (last.stop_reason === 'refusal') return 'refused';
  if (last.stop_reason === 'max_tokens') return 'cut_off';
  if (!check) return 'not_valid'; // there was no code in the answer
  return check.error ?? (checks.some((r) => r.error) ? 'repaired' : 'same');
}

/** Where the tempo of a code comes from: verdict() in score/grid.mjs, kept with the step `convert`. */
const TEMPOS = ['as_said', 'corrected', 'another_beat', 'typed'];

/** @param {object[]} rows of the table `steps` */
export function report(rows, days) {
  if (!rows.length) return `Nothing was measured in the last ${days} days.`;
  const of = (step) => rows.filter((r) => r.step === step);

  const dates = [...new Set(rows.map((r) => day(r.started_at)))].sort().map((date) => {
    const those = rows.filter((r) => day(r.started_at) === date);
    const conversions = those.filter((r) => r.step === 'conversion');
    const rewrites = those.filter((r) => r.step === 'rewrite' || r.step === 'change'); // one limit for both, too
    const examples = count(those, (r) => r.step === 'example');
    return [date, conversions.length, count(conversions, failed), rewrites.length, count(rewrites, failed), examples, cost(those)];
  });

  const line = (name, step) => {
    const those = of(step);
    return [name, those.length, count(those, failed), ...spread(those.filter(worked).map((r) => r.ms)), cost(those)];
  };
  const gpu = (name, column) => [name, '', '', ...spread(of('transcribe').map((r) => r[column]).filter(Number.isFinite)), ''];
  const steps = PARTS.map((step) => line(`  ${step}`, step));
  steps.splice(PARTS.indexOf('transcribe') + 1, 0,
    gpu('    until the GPU starts', 'gpu_delay_ms'), gpu('    the GPU at work', 'gpu_execution_ms'));

  const conversions = new Map();
  for (const row of rows) {
    const key = `${row.job} ${row.revision}`;
    conversions.set(key, [...(conversions.get(key) ?? []), row]);
  }
  const endings = [...conversions.values()].map(endingOf).filter(Boolean);
  const cleanUps = ENDINGS.map((word) => [word, count(endings, (e) => e === word)]).filter(([, n]) => n);
  const tempos = TEMPOS.map((word) => [word, count(of('convert'), (r) => r.stop_reason === word)]).filter(([, n]) => n);

  // An answer that was cut off at our limit, or refused, is not an error yet, but it ends in one.
  const reasons = rows.filter((r) => !worked(r) || ['max_tokens', 'refusal'].includes(r.stop_reason))
    .map((r) => `${r.step}: ${r.error ?? r.stop_reason}`);
  const errors = [...new Set(reasons)].sort()
    .map((reason) => [reason, count(reasons, (r) => r === reason)]);

  // The GPU job of a run that a restart has interrupted is priced when it is through.
  const unknown = count(rows, (r) => COSTS_MONEY.has(r.step) && r.usd_estimate === null && r.error !== 'server_stops');

  return [
    `The last ${days} days (UTC)`,
    // An example that was there already is no conversion: it took no time and cost nothing.
    table([['day', 'conversions', 'failed', 'rewrites', 'failed', 'examples', 'cost'], ...dates]),
    table([['step', 'times', 'failed', 'median', '90 %', 'cost'],
      line('conversion', 'conversion'), line('rewrite', 'rewrite'), line('change in words', 'change'), ...steps]),
    ...(cleanUps.length ? [table([['clean-up', 'times'], ...cleanUps])] : []),
    ...(tempos.length ? [table([['tempo', 'times'], ...tempos])] : []),
    errors.length ? table([['error', 'times'], ...errors]) : 'No errors.',
    `Cost: ${cost(rows) || '$0'}, an estimate from GPU seconds and tokens.`
      + (unknown ? ` Not in it: ${unknown} runs whose cost is not known.` : ''),
  ].join('\n\n');
}

/**
 * What the limits in dollars have counted so far. That can be more than the cost
 * above: a run whose cost is not known counts here, with about the most it can be.
 * @param {object[]} costs from readCosts()
 */
export function spending(costs, { limits, runpod }) {
  const budget = new Budget(limits, { usdPerHour: runpod.usdPerHour });
  budget.resume(costs);
  return `The limits count ${inDollars(budget.used)}.`;
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop());
if (isMain) {
  const { values } = parseArgs({ options: { days: { type: 'string', default: '7' }, dir: { type: 'string' } } });
  const days = Number(values.days);
  const config = configOrExit();
  const dir = values.dir ?? config.dataDir ?? SERVICE_DIR;
  try {
    if (!(days > 0)) throw new Error('--days needs a number');
    console.log(`${report(readSteps(dir, Date.now() - days * DAY_MS), days)}\n${spending(readCosts(dir), config)}`);
  } catch (e) {
    console.error(`No numbers from ${dir}: ${e.message}. For another folder: npm run stats -- --dir FOLDER`);
    process.exitCode = 1;
  }
}
