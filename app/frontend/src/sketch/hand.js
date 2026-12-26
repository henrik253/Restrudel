// hand.js: four works stand in the library twice, once as somebody has typed them, and once as their code was written by
// hand for this page (examples.js). The one by hand is the first version of its work, and in an address its name
// stands in the place of a number: /?piece=elise.
//
//   of       the number of the same work in the library
//   source   the score that the code was compared with, note by note
import { SONGS } from './examples.js';

const MUTOPIA = 'https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=';

export const HAND = {
  // an address may ask for any word, also for one that every object knows
  __proto__: null,
  elise: { of: 3232771, title: 'Für Elise, WoO 59', born: 1770, died: 1827, source: `${MUTOPIA}931` },
  grieg: {
    of: 4836471,
    title: 'In the Hall of the Mountain King (Peer Gynt)',
    born: 1843,
    died: 1907,
    source: `${MUTOPIA}1888`,
  },
  mozart: {
    of: 1050521,
    title: 'Rondo alla turca (Turkish March), K. 331',
    born: 1756,
    died: 1791,
    source: `${MUTOPIA}108`,
  },
  satie: { of: 5911887, title: 'Gymnopédie No. 1', born: 1866, died: 1925, source: `${MUTOPIA}37` },
};
for (const [id, piece] of Object.entries(HAND))
  Object.assign(piece, { id, by: SONGS[id].by, whom: 'piano, written by hand' });
