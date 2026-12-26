// hand.js: four works stand in the library twice, once as somebody has typed them, and once as their code was written by
// hand for this page (examples.js). The one by hand is the first version of its work, and in an address its name
// stands in the place of a number: /?piece=elise.
//
//   of       the number of the same work in the library
//   source   the score that the code was compared with, note by note
//   figure   the numbers of its drawing, as the index has them for every other piece. look.js finds the same ones, but it
//            needs a while for that, and nobody who types a letter should have to wait for it
import { SONGS } from './examples.js';

const MUTOPIA = 'https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=';

export const HAND = {
  // an address may ask for any word, also for one that every object knows
  __proto__: null,
  elise: {
    of: 3232771,
    title: 'Für Elise, WoO 59',
    born: 1770,
    died: 1827,
    source: `${MUTOPIA}931`,
    figure: {
      kind: 'frill',
      p: 11,
      q: [-0.0486, 5.3884, 0.4308, 2.0582],
      e: [0.0902, 3, 0.0629, 0],
      d: [0.0111, -0.0007, 0.0084, 0.0084],
      hues: [142, 240.4717],
    },
  },
  grieg: {
    of: 4836471,
    title: 'In the Hall of the Mountain King (Peer Gynt)',
    born: 1843,
    died: 1907,
    source: `${MUTOPIA}1888`,
    figure: {
      kind: 'knot',
      p: 11,
      q: [0.2662, 0.1856, 0.2662, 0.548],
      e: [5, 0.3189, 0, 0],
      d: [-0.0176, 0.0077, -0.0036, -0.0035],
      hues: [226, 324.3488],
    },
  },
  mozart: {
    of: 1050521,
    title: 'Rondo alla turca (Turkish March), K. 331',
    born: 1756,
    died: 1791,
    source: `${MUTOPIA}108`,
    figure: {
      kind: 'flower',
      p: 13,
      q: [2.382, -2.2361, -0.2361, -0.1856],
      e: [0.2361, 0.0546, 0, 0],
      d: [-0.0553, -0.0515, -0.0046, -0.002],
      hues: [186, 262.2737],
    },
  },
  satie: {
    of: 5911887,
    title: 'Gymnopédie No. 1',
    born: 1866,
    died: 1925,
    source: `${MUTOPIA}37`,
    figure: {
      kind: 'skin',
      p: 7,
      q: [0.1645, 0.2361, 0.0709, 0.2093],
      e: [3, 2, 2, 2.1052],
      d: [0.0525, -0.012, -0.0057, 0],
      hues: [96, 20.6484],
    },
  },
};
for (const [id, piece] of Object.entries(HAND))
  Object.assign(piece, { id, by: SONGS[id].by, whom: 'piano, written by hand' });
