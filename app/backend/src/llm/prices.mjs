// prices.mjs — what a call to the language model costs.
//
// Read on 2026-12-24 from https://platform.claude.com/docs/en/about-claude/pricing.
// A model that is not in the list has no known cost. That is null and never 0:
// `npm run stats` says how many calls it could not price.

/** US dollars per million tokens: what goes in, what comes out. */
const PRICES = {
  'claude-haiku-5-5': { in: 0.1, out: 0.5, maxIn: 100_000 }, // a longer prompt costs more
  'claude-haiku-4-5': { in: 1, out: 5 },
  'claude-sonnet-5-6': { in: 2, out: 10 },
  'claude-sonnet-5-5': { in: 2, out: 10 },
  'claude-sonnet-5': { in: 2, out: 10 },
  'claude-sonnet-4-6': { in: 3, out: 15 },
  'claude-opus-5-6': { in: 4, out: 20 },
  'claude-opus-5-5': { in: 4, out: 20 },
  'claude-opus-5': { in: 5, out: 25 },
  'claude-opus-4-8': { in: 5, out: 25 },
  'claude-opus-4-7': { in: 5, out: 25 },
  'claude-opus-4-6': { in: 5, out: 25 },
  'claude-opus-4-5': { in: 5, out: 25 },
  'claude-fable-5-2': { in: 8, out: 40 },
};

/**
 * @param {string} [model] as the API names it, with or without its date
 * @param {object} [usage] the API's own block with the token counts
 * @returns {number|null} US dollars, null when we do not know
 */
export function tokenCost(model, usage) {
  const price = PRICES[model?.replace(/-\d{8}$/, '')];
  if (!price || !usage) return null;
  // We send no cache markers. Should that change, cached tokens have prices of their own.
  if (usage.cache_creation_input_tokens || usage.cache_read_input_tokens) return null;
  if (usage.input_tokens > (price.maxIn ?? Infinity)) return null;
  return (usage.input_tokens * price.in + usage.output_tokens * price.out) / 1_000_000;
}
