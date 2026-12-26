// budget.mjs — how much money conversions may cost: all of them together in 24
// hours and in 30 days, and those of one visitor in 24 hours. What costs money is
// the GPU and the language model. An example that is ready costs nothing, so it
// opens however much is spent.
//
//   * Both times are windows that move along, not days of the calendar: otherwise
//     the money of two days could go in the hour around midnight.
//   * A job holds money from its start on, because nobody knows yet what it will
//     cost: up to eight run at once, and each of them must not count on what the
//     others are about to use. At its end only what was measured counts.
//   * What was measured are the estimates in `steps` (store.mjs), so the limit is
//     an estimate as well. The ceilings that do not depend on this server are
//     those of RunPod and Anthropic, see deploy/README.md.
//   * The list is in memory, and a start reads it from the disk. The visitor's
//     address is never on the disk, so a visitor's share begins at zero then.
import { SERVER_STOPS } from './lib/stop.mjs';
import { inWords } from './limits.mjs';
import { ERR } from './protocol.mjs';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
export const MONTH_MS = 30 * DAY_MS;

/** Ten times 0.1 is not quite 1. */
const EPSILON = 1e-9;

/** What a job holds while it runs, in US dollars: about the most that one of its kind costs when all goes well. */
export const HOLD = {
  /** Less than 1 cent for a GPU that is awake, up to 3 for one that has to start first, and 1 for the language model. */
  conversion: 0.04,
  /** Once more from the notes: usually one call for 1 cent, sometimes a second or third. */
  rewrite: 0.02,
  /** The language model reads the whole code, and at worst writes much of it, twice: 6 cents for 20,000 characters. */
  change: (code) => 0.01 + 0.05 * (code.length / 20_000),
};

/** A call to the language model that nobody can price counts like the longest one we allow. */
const UNKNOWN_CALL_USD = 0.03;

/**
 * What a step counts, also when its cost is not known (null): then it counts if
 * it can have cost something at all, and rather too much than too little.
 * @param {{step: string, ms: number, error?: string|null, usd?: number|null}} row as lib/measure.mjs writes it
 */
export function chargeOf({ step, ms, error, usd }, usdPerHour) {
  if (Number.isFinite(usd)) return usd;
  // An answer with an error code is a refusal, and nobody pays for that. A call
  // that was broken off may be on the bill.
  if (step === 'llm') return /^http_/.test(error ?? '') ? 0 : UNKNOWN_CALL_USD;
  // The GPU has worked for as long as we waited for it. When the server stopped
  // in the middle, the next one asks for the same run and gets the whole price.
  if (step === 'transcribe') return error === SERVER_STOPS.code ? 0 : (ms / HOUR_MS) * usdPerHour;
  return 0;
}

/** Who has used up what. The end of the sentence says what works again, and when. */
const USED_UP = {
  month: 'This free demo has used its money for this month.',
  day: 'This free demo has used its money for today.',
  visitor: 'You have used your share of this free demo for today.',
};

/** For each kind of work: when it works again, and what to say when no waiting helps because the limit is 0. */
const WORDS = {
  conversion: {
    again: (when) => `New conversions work again in about ${when}.`,
    never: 'This free demo is paused: nothing new can be converted at the moment.',
  },
  // One whose answer is not kept yet. The others open, which is why this one needs a reason.
  example: {
    again: (when) => `This example is not ready yet. Try it again in about ${when}.`,
    never: 'This free demo is paused, and this example is not ready yet.',
  },
  code: {
    again: (when) => `The AI can change your code again in about ${when}.`,
    never: 'This free demo is paused: the AI cannot change your code at the moment.',
  },
};

/** Not money that is gone, but money that running jobs hold: most of it comes back when they end. */
const BUSY = {
  everybody: 'Many conversions are running right now. Try again in a minute.',
  visitor: 'Your other conversions are still running. Try again in a minute.',
};

const sum = (amounts) => amounts.reduce((total, usd) => total + usd, 0);

export class Budget {
  /** Which job holds how much: "<job>/<revision>" -> {visitor, usd, measured} */
  #held = new Map();

  /** @param {{enabled: boolean, usdPerDay?: number, usdPerMonth?: number, usdPerVisitor?: number}} limits */
  constructor({ enabled, usdPerDay, usdPerMonth, usdPerVisitor }, { usdPerHour = 0, now = Date.now } = {}) {
    this.enabled = enabled;
    this.usdPerHour = usdPerHour;
    this.now = now;
    /** What was spent, oldest first: {at, usd, visitor} */
    this.spent = [];
    this.rules = {
      month: { max: usdPerMonth, windowMs: MONTH_MS },
      day: { max: usdPerDay, windowMs: DAY_MS },
      visitor: { max: usdPerVisitor, windowMs: DAY_MS },
    };
  }

  /** After a start: what the servers before this one have spent. */
  resume(rows) {
    const before = rows.map((row) => ({ at: row.startedAt + row.ms, usd: chargeOf(row, this.usdPerHour), visitor: null }));
    this.spent = [...before, ...this.spent].filter(({ usd }) => usd > 0).sort((a, b) => a.at - b.at);
  }

  /**
   * Is there money for a job that can cost `usd`? Asking changes nothing. Who gets
   * null has to hold() it before anybody else can ask.
   * @param {string|null} visitor null: a program of our own, which has no share
   * @param {'conversion'|'example'|'code'} about what it is, for the words
   * @returns {null | {code: 'budget_used'|'server_busy', message: string, retryAfterSec?: number}} the refusal
   */
  refusal(visitor, usd, about = 'conversion') {
    if (!this.enabled || usd === 0) return null;
    const now = this.now();
    const waits = Object.keys(this.rules)
      .filter((rule) => rule !== 'visitor' || visitor !== null)
      .map((rule) => ({ rule, ms: this.#wait(usd, this.rules[rule], rule === 'visitor' ? visitor : undefined, now) }))
      .filter(({ ms }) => ms !== null);
    if (!waits.length) return null;
    const { rule, ms } = waits.reduce((longest, one) => (one.ms > longest.ms ? one : longest));
    if (ms === 0) return { code: ERR.SERVER_BUSY, message: BUSY[rule] ?? BUSY.everybody, retryAfterSec: 60 };
    if (ms === Infinity) return { code: ERR.BUDGET_USED, message: WORDS[about].never };
    const retryAfterSec = Math.ceil(ms / 1000);
    return { code: ERR.BUDGET_USED, message: `${USED_UP[rule]} ${WORDS[about].again(inWords(retryAfterSec))}`, retryAfterSec };
  }

  /**
   * How long until a rule has room for `usd` more.
   * @param {string} [visitor] only what this one has used; undefined: what all have used
   * @returns {number|null} null: it has. 0: as soon as a running job ends. Infinity: never
   */
  #wait(usd, { max, windowMs }, visitor, now) {
    const counts = (entry) => visitor === undefined || entry.visitor === visitor;
    const spent = this.spent.filter((entry) => entry.at > now - windowMs && counts(entry));
    const held = sum([...this.#held.values()].filter(counts).map((job) => Math.max(0, job.usd - job.measured)));
    const fits = (used) => used + usd <= max + EPSILON;
    let used = sum(spent.map((entry) => entry.usd));
    if (fits(used + held)) return null;
    if (fits(used)) return 0;
    if (!fits(0)) return Infinity;
    // The oldest go out of the window first. What is held may be spent a moment
    // from now, so that goes last.
    for (const entry of spent) {
      used -= entry.usd;
      if (fits(used + held)) return entry.at + windowMs - now;
    }
    return windowMs;
  }

  /** A job begins: from now on nobody else can have this money. */
  hold(job, visitor, usd) {
    this.#held.set(job, { visitor, usd, measured: 0 });
  }

  /** One of its steps is over, and has its cost, or none that anybody knows. */
  spend(job, visitor, row) {
    const usd = chargeOf(row, this.usdPerHour);
    if (!(usd > 0)) return;
    this.spent.push({ at: row.startedAt + row.ms, usd, visitor });
    const held = this.#held.get(job);
    if (held) held.measured += usd;
  }

  /** The job is over, and nothing works on it any more: what it did not use is free again. */
  release(job) {
    this.#held.delete(job);
  }

  /** Once a minute: what is too old to count goes, and after a day it is nobody's any more. */
  sweep() {
    const now = this.now();
    this.spent = this.spent.filter(({ at }) => at > now - MONTH_MS);
    for (const entry of this.spent) {
      if (entry.at > now - DAY_MS) break;
      entry.visitor = null;
    }
  }

  /** What the last 24 hours and 30 days have cost, and what they may cost. */
  get used() {
    const now = this.now();
    const of = ({ max, windowMs }) => ({
      usd: sum(this.spent.filter(({ at }) => at > now - windowMs).map((entry) => entry.usd)),
      max: this.enabled ? max : null,
    });
    return { day: of(this.rules.day), month: of(this.rules.month) };
  }

  /** Which limit is in the way of a new conversion? For /healthz. */
  get state() {
    if (!this.enabled) return 'off';
    const { day, month } = this.used;
    const full = ({ usd, max }) => usd + HOLD.conversion > max + EPSILON;
    if (full(month)) return 'month';
    return full(day) ? 'day' : 'ok';
  }
}

const dollars = (usd) => `$${Number.isInteger(usd) ? usd : usd.toFixed(2)}`;
const part = ({ usd, max }) => `$${usd.toFixed(2)}${max === null ? '' : ` of ${dollars(max)}`}`;

/** The two sums in words, for whoever runs the server. @param {Budget['used']} used */
export const inDollars = ({ day, month }) =>
  `${part(day)} in the last 24 hours, ${part(month)} in the last 30 days${day.max === null ? ' (LIMITS=off: no limit)' : ''}`;
