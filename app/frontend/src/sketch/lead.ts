// lead.ts — which tones are the melody, the line one would sing. The small
// listener (hear.js) and the converter's notes (score.ts) ask the same function.

export interface Tone {
  /** Pitch as a MIDI number. */
  p: number;
  /** How loud; only compared with the tones around it. */
  y: number;
  /** When it begins, in any unit of musical time. */
  q: number;
}

// What makes a tone the melody: loud, high, and near the tone before it.
const TASTE = { base: 2.33, loud: 1.82, above: 1.3, below: 0.45, jump: 1.85, low: 0.15 };

/** A chain of tones so far: its worth, its last tone, and the chain before that. */
interface Chain<T> {
  worth: number;
  tone: T | null;
  before: Chain<T> | null;
}

/**
 * The best chain through groups of tones that begin together: at most one tone
 * of every group, and a group may be left out. `twoBeats` is the time of two
 * beats in the unit of `q`; as far as that a tone is compared with its neighbours.
 */
export function leading<T extends Tone>(groups: T[][], twoBeats: number): Set<T> {
  let chains: Chain<T>[] = [{ worth: 0, tone: null, before: null }]; // the best one for every last pitch
  groups.forEach((group, i) => {
    const near = groups
      .slice(Math.max(0, i - 6), i + 7)
      .filter((g) => Math.abs(g[0].q - group[0].q) <= twoBeats)
      .flat();
    const highest = Math.max(...near.map((n) => n.p));
    const loudest = Math.max(...near.map((n) => n.y));
    const longer = group.map((n): Chain<T> => {
      const gain =
        TASTE.base +
        TASTE.loud * Math.log(n.y / loudest + 0.02) -
        TASTE.above * group.filter((x) => x.p > n.p && x.y > 0.25 * n.y).length -
        (TASTE.below * (highest - n.p)) / 12 -
        (TASTE.low * Math.max(0, 57 - n.p)) / 12;
      let best: Chain<T> | null = null;
      for (const chain of chains) {
        const last = chain.tone;
        const leap = last ? Math.max(0, Math.abs(last.p - n.p) - 2) / 12 : 0; // two half tones are no leap
        const fresh = last ? Math.max(0.3, 1 - (n.q - last.q) / (4 * twoBeats)) : 1; // after a rest it matters less
        const worth = chain.worth + gain - TASTE.jump * leap * fresh;
        if (!best || worth > best.worth) best = { worth, tone: n, before: chain };
      }
      return best!;
    });
    for (const chain of longer) {
      const same = chains.findIndex((c) => c.tone?.p === chain.tone!.p);
      if (same < 0) chains.push(chain);
      else if (chain.worth > chains[same].worth) chains[same] = chain;
    }
  });
  const out = new Set<T>();
  let chain: Chain<T> | null = chains.reduce((a, b) => (b.worth > a.worth ? b : a));
  for (; chain?.tone; chain = chain.before) out.add(chain.tone);
  return out;
}
