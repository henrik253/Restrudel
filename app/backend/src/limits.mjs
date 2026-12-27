// limits.mjs — how often one visitor, and all visitors together, may use what
// costs money (GPU and LLM time) or fills the server (uploads). How much money
// that may be in all is another question: budget.mjs.
//
// Visitors are told apart by their network address. Addresses and counts stay in
// memory: nothing is logged or stored, and a restart begins at zero.

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export class RequestLimits {
  #uses = new Map(); // "<what> <who>" -> {times: oldest first, windowMs}
  #sweptAt = 0;

  constructor(limits, { now = Date.now } = {}) {
    this.enabled = limits.enabled;
    this.now = now;
    const visitor = (max, text) => ({ max, text, windowMs: HOUR_MS, shared: false });
    const everybody = (max, text) => ({ max, text, windowMs: DAY_MS, shared: true });
    this.rules = {
      convert: [
        visitor(limits.conversionsPerHour, 'You have used your conversions for this hour'),
        everybody(limits.conversionsPerDay, 'This demo has used its conversions for today'),
      ],
      regenerate: [
        visitor(limits.regenerationsPerHour, 'You have regenerated often enough for this hour'),
        everybody(limits.regenerationsPerDay, 'This demo has used its AI budget for today'),
      ],
      upload: [visitor(limits.uploadsPerHour, 'You have uploaded enough songs for this hour')],
      // An example that is converted already. No one else's use takes it away.
      example: [visitor(limits.examplesPerHour, 'You have opened enough examples for this hour')],
    };
  }

  /**
   * Count one use of `what` by `visitor`.
   * @param {string|null} visitor null: a program of our own, which counts only for all together
   * @returns {null | {code: 'rate_limited', message: string, retryAfterSec: number}}
   *   null when it is allowed, otherwise the refusal (which is not counted)
   */
  use(what, visitor) {
    if (!this.enabled) return null;
    const now = this.now();
    this.#sweep(now);
    const checked = this.#rulesFor(what, visitor).map((rule) => ({ ...rule, times: this.#timesOf(rule, now) }));
    for (const { max, windowMs, text, times } of checked) {
      if (times.length < max) continue;
      const retryAfterSec = Math.ceil(((times[0] ?? now) + windowMs - now) / 1000);
      return { code: 'rate_limited', message: `${text}. Try again in ${inWords(retryAfterSec)}.`, retryAfterSec };
    }
    for (const { key, windowMs, times } of checked) this.#uses.set(key, { times: [...times, now], windowMs });
    return null;
  }

  /**
   * Nothing came of a use of `what` by `visitor`, and that was our fault: the
   * last one does not count. A visitor gets as many back as the limit allows
   * and no more, so that it stays a limit when everything fails.
   */
  giveBack(what, visitor) {
    if (!this.enabled) return;
    const now = this.now();
    const rules = this.#rulesFor(what, visitor);
    const own = rules.find((rule) => !rule.shared);
    if (own) {
      const back = { ...own, key: `${own.key} back` };
      const times = this.#timesOf(back, now);
      if (times.length >= own.max) return;
      this.#uses.set(back.key, { times: [...times, now], windowMs: own.windowMs });
    }
    for (const rule of rules) this.#uses.set(rule.key, { times: this.#timesOf(rule, now).slice(0, -1), windowMs: rule.windowMs });
  }

  /** What applies to this visitor, each with the key it is counted under. */
  #rulesFor(what, visitor) {
    return this.rules[what]
      .filter((rule) => rule.shared || visitor !== null)
      .map((rule) => ({ ...rule, key: `${what} ${rule.shared ? '*' : visitor}` }));
  }

  /** The uses that still count, oldest first. */
  #timesOf({ key, windowMs }, now) {
    return (this.#uses.get(key)?.times ?? []).filter((t) => t > now - windowMs);
  }

  /** Once an hour, forget everyone whose uses no longer count. */
  #sweep(now) {
    if (now - this.#sweptAt < HOUR_MS) return;
    this.#sweptAt = now;
    for (const [key, { times, windowMs }] of this.#uses) {
      if (!times.length || times.at(-1) <= now - windowMs) this.#uses.delete(key);
    }
  }
}

export function inWords(seconds) {
  if (seconds <= 60) return 'a minute';
  if (seconds <= 90 * 60) return `${Math.ceil(seconds / 60)} minutes`;
  if (seconds <= 48 * 3600) return `${Math.ceil(seconds / 3600)} hours`;
  return `${Math.ceil(seconds / (24 * 3600))} days`;
}

const LOOPBACK = /^(::ffff:)?127\.|^::1$/;

/** Did a program on this machine send it, and not Caddy for somebody else? */
export const fromThisMachine = (req) => LOOPBACK.test(req.socket.remoteAddress ?? '') && !req.headers['x-forwarded-for'];

/**
 * Who sent this request? Behind Caddy every connection comes from this machine,
 * and the visitor is the last entry of X-Forwarded-For, the one Caddy wrote. From
 * anywhere else the header proves nothing, so the connection itself counts.
 */
export function visitorOf(req) {
  const direct = req.socket.remoteAddress ?? '';
  const fromProxy = LOOPBACK.test(direct);
  const forwarded = fromProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1).trim() : '';
  return network(forwarded || direct);
}

/** An IPv4 address as it is; of an IPv6 address the /64 network, which one household or server owns whole. */
function network(address) {
  const ip = address.toLowerCase().replace(/^::ffff:(?=\d+\.)/, '');
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.split('::');
  const groups = head ? head.split(':') : [];
  if (tail !== undefined) {
    const rest = tail ? tail.split(':') : [];
    while (groups.length + rest.length < 8) groups.push('0');
    groups.push(...rest);
  }
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}
