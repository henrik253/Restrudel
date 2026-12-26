// Tests for the programs that name and sort the pieces of the library, without the files of the collection:
//
//     node --test library/library.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { clean, titleOf } from './titles.mjs';
import { catalogue, forWhom, sameWorks, similar } from './works.mjs';

const row = (title, composer, more = {}) => ({ title, composer, work: '', ...more });
/** A score of one line with these pitches, a quarter note each. */
const tune = (...pitches) => ({
  lines: [{ name: 'flute', sound: 'gm_flute' }],
  line: pitches.map(() => 0),
  notes: pitches.map((p, i) => [i * 100, 100, p, 70, 1, 0]),
});
const JOLLY = [60, 62, 64, 60, 67, 65, 64, 62, 60, 67, 72, 71, 69],
  SOLEMN = [60, 63, 67, 72, 71, 72, 68, 65, 62, 59, 60, 55, 48];

test('titles: the composer, the workshop and the spelling of numbers go, the name stays', () => {
  for (const [composer, from, to] of [
    ['Johann Sebastian Bach', 'Bach - Sonata No. 1 in G minor - BWV1001 - Presto (WIP)', 'Sonata No. 1 in G minor, BWV 1001 - Presto'],
    ['Johann Sebastian Bach', 'J.S. Bach: Prelude in C Major BWV 846', 'Prelude in C Major, BWV 846'],
    ['Frédéric Chopin', 'Chopin, Frédéric - Nocturne op.9 no2', 'Nocturne Op. 9 No. 2'],
    ['Ludwig van Beethoven', 'FÜR ELISE - Ludwig van Beethoven (1770-1827)', 'Für Elise'],
    ['Antonín Dvořák', 'Dvorak Symphony No 9', 'Symphony No. 9'],
    ['Niccolò Paganini', 'Variations on a theme of Paganini', 'Variations on a theme of Paganini'],
  ])
    assert.equal(clean(from, composer), to);
});

test('titles: a flat of which only one byte is left, and texts that are lost', () => {
  const mozart = 'Wolfgang Amadeus Mozart';
  assert.equal(clean('Mozart: Symphony No. 39 in E\u00e2 Major K. 543: I. Adagio', mozart), 'Symphony No. 39 in E-flat Major, K. 543: I. Adagio');
  assert.equal(clean('Prelude in C\u00e2 minor', 'Alexander Scriabin'), 'Prelude in C-sharp minor');
  // what is printed on the score helps when the title cannot be read, and the name of the work when nobody has given one
  const lost = '\u00d0\u00d1\u00d0\u00d1\u0081\u00d0 \u00d0\u0083';
  assert.equal(titleOf(row(lost, mozart), ['Eine kleine Nachtmusik']), 'Eine kleine Nachtmusik');
  assert.equal(titleOf(row('untitled', mozart, { work: 'Ave verum corpus K.618' })), 'Ave verum corpus, K. 618');
  assert.match(titleOf(row('BWV 1007', 'Johann Sebastian Bach', { work: 'Cello Suite No.1 BWV 1007' })), /^Cello Suite No\. 1/);
});

test('titles: the words come first and the number of the catalogue after them', () => {
  const bach = 'Johann Sebastian Bach';
  for (const [from, to] of [
    ['BWV 855: The Well-tempered Clavier Book I - X (A = 415 Hz) - Harpsichord sound', 'Prelude and Fugue in E minor, BWV 855 (Well-Tempered Clavier, Book 1)'],
    ['BWV 886 The Well-Tempered Clavier Part II Praeludium XVII', 'Prelude in A-flat major, BWV 886 (Well-Tempered Clavier, Book 2)'],
    ['BWV 812 French Suite I Menuet I & II', 'French Suite No. 1 in D minor, BWV 812: Menuet I & II'],
    ['BWV 779: Invention VIII', 'Invention No. 8 in F major, BWV 779'],
    ['BWV 988 Goldberg Variations: Variation IV', 'Goldberg Variations, BWV 988: Variation IV'],
    ['BWV 1047 Brandenburg Concerto II in F major', 'Brandenburg Concerto No. 2 in F major, BWV 1047'],
    ['BWV 593 - Organ Concerto in A Minor', 'Organ Concerto in A Minor, BWV 593'],
    ['Aria from BWV 1068', 'Aria from BWV 1068'],
  ])
    assert.equal(clean(from, bach), to);
});

test('numbers of catalogues', () => {
  assert.deepEqual(catalogue('Nocturnes Op.9 No.2'), { name: 'op', number: '9', part: '2' });
  assert.deepEqual(catalogue('Toccata', 'BWV 565'), { name: 'bwv', number: '565', part: '' });
  assert.equal(catalogue('Greensleeves'), null);
});

test('one work: the same name, or the same melody in any key, but not another number', () => {
  const work = (...pieces) => sameWorks(pieces.map(([title, pitches, by = 'Somebody Old']) => ({ title, by, work: '', score: tune(...pitches) })));
  const up = JOLLY.map((p) => p + 5);
  let [a, b, c] = work(['Canon of the Birds', JOLLY], ['Canon of the Birds (string quartet)', SOLEMN], ['Song of the River', SOLEMN.map((p) => p - 3)]);
  assert.equal(a, b);
  assert.equal(b, c);
  [a, b, c] = work(['Minuet', JOLLY], ['Minuet', SOLEMN], ['Dance for Anna', up]);
  assert.notEqual(a, b); // the same word for two pieces
  assert.equal(a, c);
  [a, b] = work(['Nocturne Op. 9 No. 1', JOLLY], ['Nocturne Op. 9 No. 2', up]);
  assert.notEqual(a, b);
  [a, b] = work(['Mass for three voices', JOLLY], ['Mass for four voices', SOLEMN]);
  assert.notEqual(a, b);
  [a, b] = work(['Dance for Anna', JOLLY], ['Dance for Anna', JOLLY, 'Somebody Else']);
  assert.notEqual(a, b);
});

test('one work: for how many instruments, or a title without its number', () => {
  const work = (...pieces) => sameWorks(pieces.map(([title, pitches]) => ({ title, by: 'Somebody Old', work: '', score: tune(...pitches) })));
  const other = [67, 60, 64, 65, 62, 71, 60, 57, 64, 62, 60, 55, 59, 60, 67, 64];
  let [a, b, c] = work(['Dance of the Birds', JOLLY], ['Dance of the Birds for three pianos', SOLEMN]);
  assert.equal(a, b);
  [a, b] = work(['Largo from the River Symphony, Op. 95', JOLLY], ['Largo from the River Symphony', SOLEMN]);
  assert.equal(a, b);
  // two works are called that: nobody knows which one is meant
  [a, b, c] = work(['River Symphony, Op. 95', JOLLY], ['River Symphony, Op. 12', SOLEMN], ['River Symphony', other]);
  assert.equal(new Set([a, b, c]).size, 3);
  // only the kind of piece is the same
  [a, b] = work(['Nocturne Op. 9', JOLLY], ['Nocturne', SOLEMN]);
  assert.notEqual(a, b);
});

test('for whom', () => {
  const whom = (...lines) => forWhom(lines.map((x) => ({ name: x.split(':')[0], sound: x.split(':')[1] ?? 'piano' })));
  assert.equal(whom('right hand', 'left hand'), 'piano');
  assert.equal(whom('right hand:gm_harpsichord', 'left hand:gm_harpsichord'), 'harpsichord');
  assert.equal(whom('violin:gm_violin', 'right hand', 'left hand'), 'violin and piano');
  assert.equal(whom('right hand 1', 'left hand 1', 'right hand 2', 'left hand 2'), 'piano, four hands');
  assert.equal(whom(...['soprano', 'alto', 'tenor', 'bass'].map((n) => `${n}:gm_choir_aahs`)), 'choir');
  assert.equal(whom('violin 1:gm_violin', 'violin 2:gm_violin', 'viola:gm_viola', 'cello:gm_cello'), 'string quartet');
});

test('similar pieces: never the same work or name, two of a composer at most, and not always the same six', () => {
  const pieces = Array.from({ length: 120 }, (_, i) => ({
    title: `${['Dawn', 'Rain', 'Hunt', 'Mill', 'Snow', 'Fair', 'Lake', 'Wolf'][i % 8]}song ${'abcdefghijklmno'[i % 15]}${i}`,
    by: `Composer ${i % 20}`,
    work: Math.floor(i / 2),
    liked: 7 - i / 30,
    feel: { pace: (i % 7) / 3, beat: 0, mood: i % 2, high: 0, even: 0, full: 0, held: 0, leap: 0, time: 0, voice: 0, whom: i % 3 ? 'piano' : 'choir' },
  }));
  const lists = similar(pieces),
    times = new Map();
  lists.forEach((list, i) => {
    assert.equal(list.length, 6);
    assert.equal(new Set(list).size, 6);
    for (const j of list) {
      assert.notEqual(pieces[j].work, pieces[i].work);
      assert.ok(list.filter((k) => pieces[k].by === pieces[j].by).length <= 2);
      times.set(j, (times.get(j) ?? 0) + 1);
    }
  });
  assert.ok(times.size > 40, `${times.size} different pieces are recommended`);
});
