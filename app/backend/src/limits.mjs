// limits.mjs — how much one visitor, and all visitors together, may use what
// costs money (GPU and LLM time) or fills the server (uploads).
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
   * @returns {null | {code: 'rate_limited', message: string, retryAfterSec: number}}
   *   null when it is allowed, otherwise the refusal (which is not counted)
   */
  use(what, visitor) {
    if (!this.enabled) return null;
    const now = this.now();
    this.#sweep(now);
    const checked = this.rules[what].map((rule) => {
      const key = `${what} ${rule.shared ? '*' : visitor}`;
      const times = (this.#uses.get(key)?.times ?? []).filter((t) => t > now - rule.windowMs);
      return { ...rule, key, times };
    });
    for (const { max, windowMs, text, times } of checked) {
      if (times.length < max) continue;
      const retryAfterSec = Math.ceil(((times[0] ?? now) + windowMs - now) / 1000);
      return { code: 'rate_limited', message: `${text}. Try again in ${inWords(retryAfterSec)}.`, retryAfterSec };
    }
    for (const { key, windowMs, times } of checked) this.#uses.set(key, { times: [...times, now], windowMs });
    return null;
  }

  /** Once an hour, forget everyone whose uses no longer count. */
  #sweep(now) {
    if (now - this.#sweptAt < HOUR_MS) return;
    this.#sweptAt = now;
    for (const [key, { times, windowMs }] of this.#uses) {
      if (times.at(-1) <= now - windowMs) this.#uses.delete(key);
    }
  }
}

function inWords(seconds) {
  if (seconds <= 60) return 'a minute';
  if (seconds <= 90 * 60) return `${Math.ceil(seconds / 60)} minutes`;
  return `${Math.ceil(seconds / 3600)} hours`;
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
