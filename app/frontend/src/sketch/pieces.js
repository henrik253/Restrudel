// pieces.js: the library as the page uses it. It is library.ts, and in the four works that are written by hand
// (hand.js) that version stands first.
import { HAND } from './hand.js';
import { library } from './library.ts';

const twins = new Map(Object.values(HAND).map((piece) => [piece.of, piece.id])),
  byHand = (id, twin) => ({ ...twin, ...HAND[id] }),
  better = (piece) => (twins.has(piece.id) ? byHand(twins.get(piece.id), piece) : piece);

export function pieces(shelf = library()) {
  return {
    ...shelf,
    async find(text, most) {
      const result = await shelf.find(text, most);
      return {
        ...result,
        found: result.found.map((one) => {
          const twin = one.versions.find((piece) => twins.has(piece.id));
          if (!twin) return one;
          const first = better(twin);
          return { piece: first, versions: [first, ...one.versions] };
        }),
      };
    },
    about: async (id) => (HAND[id] ? byHand(id, null) : typeof id === 'number' ? shelf.about(id) : null),
    more: async (id) => (await shelf.more(HAND[id]?.of ?? id)).map(better),
    tips: async (day) => (await shelf.tips(day)).map(better),
  };
}
