// finder.test.ts — the rules of the search on the start page: the address of a piece, what a row says of it, which letters
// are underlined, and the works that are written by hand. What the search finds: library.test.ts. How it feels to
// use it: test/browser/steps/find-*.json.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import { addressOf, nameOf, pieceIn, tabTitle } from '../src/sketch/address.ts';
import { SONGS } from '../src/sketch/examples.js';
import { HAND } from '../src/sketch/hand.js';
import { library, spotted } from '../src/sketch/library.ts';
import { look } from '../src/sketch/look.js';
import { pieces } from '../src/sketch/pieces.js';
import { engrave } from '../src/sketch/small.js';
import { howMany, lastName, shorter, shortName, together, years } from '../src/sketch/words.ts';

const FILES = new URL('../public/library/', import.meta.url);
const fromDisk = async (name: string) => JSON.parse(readFileSync(new URL(name, FILES), 'utf8'));
const lib = pieces(library(fromDisk));
const index = await fromDisk('index.json');

describe('the address of a piece', () => {
  it('leads to it and nowhere else', () => {
    for (const id of [3232771, 7, 'elise']) assert.equal(pieceIn(new URL(addressOf(id), 'https://x.org').search), id);
    assert.equal(addressOf(5300478), '/?piece=5300478');
    assert.equal(addressOf('elise', '/sketch.html'), '/sketch.html?piece=elise');
  });

  it('is nothing when nobody asks for a piece', () => {
    for (const search of ['', '?', '?piece=', '?piece=%20', '?other=5300478'])
      assert.equal(pieceIn(search), null, search);
  });

  it('survives what a mail or a chat makes of it', () => {
    assert.equal(pieceIn('?piece=5300478&utm_source=mail'), 5300478);
    assert.equal(pieceIn('?piece=%205300478%20'), 5300478);
    assert.equal(pieceIn('?piece=Elise'), 'elise');
  });

  it('asks for what cannot be there, so that the visitor hears of it', async () => {
    for (const search of [
      '?piece=0',
      '?piece=-1',
      '?piece=1e9',
      '?piece=<b>',
      '?piece=__proto__',
      '?piece=99999999999999999999',
    ]) {
      const id = pieceIn(search);
      assert.notEqual(id, null, search);
      assert.equal(await lib.about(id), null, search);
    }
    assert.equal(await lib.about(1), null);
  });

  it('has a name for the tab, and one for the drawing that no other piece has', () => {
    assert.equal(
      tabTitle({ title: 'Für Elise', by: 'Ludwig van Beethoven' }),
      'Für Elise by Ludwig van Beethoven | Restrudel',
    );
    // music.js adds the number of notes to it: 12 + 3 and 1 + 23 must not be the same
    assert.equal(typeof (12 + nameOf(3)), 'string');
    assert.notEqual(12 + nameOf(3), 1 + nameOf(23));
  });
});

describe('the name under a small figure', () => {
  const NAMES: [string, string][] = [
    ['Für Elise, WoO 59', 'Für Elise'],
    ['Moonlight Sonata, Op. 27 No. 2: Presto agitato', 'Moonlight Sonata'],
    ['Piano Sonata No. 8 ("Pathétique"), Op. 13: Grave', 'Pathétique Sonata'],
    ['Étude in A minor, Op. 25 No. 11 ("Winter Wind")', 'Winter Wind Étude'],
    ['Symphony No. 9 ("From the New World"), Op. 95: Allegro con fuoco', 'From the New World'],
    ['Symphony No. 5 in C minor, Op. 67: Allegro con brio (easy)', 'Symphony No. 5'],
    ['Nocturne in E-flat major, Op. 9 No. 2', 'Nocturne in E-flat major'],
    ['Minuet in G major, BWV Anh. 114 (Notebook for Anna Magdalena Bach)', 'Minuet in G major'],
    ['In the Hall of the Mountain King (Peer Gynt)', 'In the Hall of the Mountain King'],
    ['Cello Suite No. 1 in G major, BWV 1007: Prelude', 'Cello Suite No. 1: Prelude'],
    ["Scheherazade, Op. 35: The Sea and Sinbad's Ship", 'Scheherazade'],
    ['Melody in F, Op. 3 No. 1', 'Melody in F'],
    ['Oh! Susanna', 'Oh! Susanna'],
    ['Twinkle, Twinkle, Little Star (Ah! vous dirai-je, maman), K. 265', 'Twinkle, Twinkle, Little Star'],
  ];
  for (const [title, name] of NAMES) it(title, () => assert.equal(shortName(title), name));

  it('is never empty, and never longer than the title', () => {
    for (const title of index.title) {
      const name = shortName(title);
      assert.ok(name.trim().length > 0 && name.length <= title.length + 1, `${title} → ${name}`);
      assert.ok(!/^[\s,:]|[\s,:]$/.test(name), `${title} → ${name}`);
    }
  });

  it('becomes shorter, but never nothing, where two lines have no room for it', () => {
    for (const [name, ...less] of [
      ['Violin Concerto in E minor', 'Violin Concerto'],
      ['Trumpet Concerto in E-flat major', 'Trumpet Concerto'],
      ['Toccata and Fugue in D minor', 'Toccata and Fugue'],
      ['Brandenburg Concerto No. 2', 'Brandenburg Concerto'],
      ['The School of Velocity - No. 1', 'The School of Velocity', 'School of Velocity'],
      ['Goldberg Variations: Aria', 'Goldberg Variations'],
      ['Twinkle, Twinkle, Little Star', 'Twinkle, Twinkle'],
      ['Wachet auf, ruft uns die Stimme', 'Wachet auf'],
      ['The Cold Song, King Arthur', 'The Cold Song', 'Cold Song'],
      ['The Girl with the Flaxen Hair', 'Girl with the Flaxen Hair'],
      ['In the Hall of the Mountain King', 'Hall of the Mountain King', 'Mountain King'],
      ['The Arrival of the Queen of Sheba', 'Arrival of the Queen of Sheba', 'Queen of Sheba'],
      ['Dance of the Sugar Plum Fairy', 'Sugar Plum Fairy'],
      ['Waltz of the Flowers'],
      ['Va, pensiero'],
    ])
      assert.deepEqual(shorter(name), less, name);
    for (const title of index.title)
      for (const name of shorter(shortName(title))) assert.ok(name.length > 4, `${title}: "${name}"`);
  });

  it('names the composer as people do', () => {
    const BY: [string, string][] = [
      ['Ludwig van Beethoven', 'Beethoven'],
      ['Johann Sebastian Bach', 'Bach'],
      ['Carl Philipp Emanuel Bach', 'C. P. E. Bach'],
      ['Leopold Mozart', 'L. Mozart'],
      ['Johann Strauss II', 'Strauss II'],
      ['Nikolai Rimsky-Korsakov', 'Rimsky-Korsakov'],
      ['Hildegard von Bingen', 'Hildegard von Bingen'],
      ['Francisco Tárrega', 'Tárrega'],
    ];
    for (const [by, name] of BY) assert.equal(lastName(by), name);
    for (const [by] of index.composers) assert.ok(lastName(by).length > 1, by);
  });

  it('keeps a number in one line with its sign, and the words of a key', () => {
    const NBSP = '\u00a0';
    for (const [title, one] of [
      ['Nocturne in D-flat major, Op. 27 No. 2', 'Nocturne in D-flat_major, Op._27 No._2'],
      ['Cello Suite No. 1 in G major, BWV 1007: Prelude', 'Cello Suite No._1 in G_major, BWV_1007: Prelude'],
      ['Requiem in D minor, K. 626: III. Lacrimosa', 'Requiem in D_minor, K._626: III. Lacrimosa'],
      ['Prelude and Fugue in F♯ minor', 'Prelude and Fugue in F♯_minor'],
      ['Piano Sonata, Hob. XVI:37', 'Piano Sonata, Hob._XVI:37'],
      ['Swan Lake, Act II No. 14', 'Swan Lake, Act_II No._14'],
      ['12 Variations', '12 Variations'],
    ])
      assert.equal(together(title), one.replaceAll('_', NBSP));
    for (const title of index.title) assert.equal(together(title).replaceAll(NBSP, ' '), title);
  });

  it('says the years, and how many there are', () => {
    assert.equal(years({ born: 1770, died: 1827 }), '1770–1827');
    assert.equal(howMany(7, 31), '7 of 31 pieces');
    assert.equal(howMany(7, 1031), '7 of 1,031 pieces');
    assert.equal(howMany(7, 7), '7 pieces');
    assert.equal(howMany(1, 1), '1 piece');
  });
});

describe('the letters that fit', () => {
  const marked = (title: string, by: string, typed: string) =>
    [title, by]
      .map((text, i) => {
        let out = '',
          at = 0;
        for (const [from, to] of spotted([title, by], typed)[i]) {
          out += `${text.slice(at, from)}[${text.slice(from, to)}]`;
          at = to;
        }
        return out + text.slice(at);
      })
      .join(' | ');
  const MOON: [string, string] = ['Moonlight Sonata, Op. 27 No. 2: Presto agitato', 'Ludwig van Beethoven'];

  it('begin the words', () => {
    assert.equal(marked(...MOON, 'moonl'), '[Moonl]ight Sonata, Op. 27 No. 2: Presto agitato | Ludwig van Beethoven');
    assert.equal(
      marked(...MOON, 'beeth so'),
      'Moonlight [So]nata, Op. 27 No. 2: Presto agitato | Ludwig van [Beeth]oven',
    );
    assert.equal(marked(...MOON, 'light'), 'Moonlight Sonata, Op. 27 No. 2: Presto agitato | Ludwig van Beethoven');
  });

  it('keep their accents, however they were typed', () => {
    for (const typed of ['fur elise', 'fuer elise', 'Für Elise', 'FÜR ELISE'])
      assert.equal(
        marked('Für Elise, WoO 59', 'Ludwig van Beethoven', typed),
        '[Für] [Elise], WoO 59 | Ludwig van Beethoven',
      );
    assert.equal(marked('Größe', 'Antonín Dvořák', 'grosse dvora'), '[Größe] | Antonín [Dvořá]k');
  });

  it('are the whole word when it has another name or a slip in it', () => {
    assert.equal(
      marked('Waltz in A minor, B. 150', 'Frédéric Chopin', 'valse chopen'),
      '[Waltz] in A minor, B. 150 | Frédéric [Chopin]',
    );
    assert.equal(
      marked('Swan Lake', 'Pyotr Ilyich Tchaikovsky', 'tschaikowski'),
      'Swan Lake | Pyotr Ilyich [Tchaikovsky]',
    );
  });

  it('take a number of a catalogue together with its sign', () => {
    assert.equal(marked(...MOON, 'op 27'), 'Moonlight Sonata, [Op. 27] No. 2: Presto agitato | Ludwig van Beethoven');
    assert.equal(marked(...MOON, 'op2'), 'Moonlight Sonata, [Op. 2]7 No. 2: Presto agitato | Ludwig van Beethoven');
    assert.equal(
      marked('Cantata BWV 147', 'Johann Sebastian Bach', 'bwv 147'),
      'Cantata [BWV 147] | Johann Sebastian Bach',
    );
  });

  it('lie inside the text, in order, and never over each other', () => {
    for (const typed of ['a', 'the', 'ba', 'sonata in c minor op 1', '5', 'mozart mozart moz', '((', '’', 'ß', '   '])
      for (let i = 0; i < index.title.length; i += 37) {
        const texts = [index.title[i], index.composers[index.by[i]][0]];
        spotted(texts, typed).forEach((places, k) => {
          let at = 0;
          for (const [from, to] of places) {
            assert.ok(from >= at && to > from && to <= texts[k].length, `${typed} in ${texts[k]}`);
            at = to;
          }
        });
      }
  });
});

describe('the works that are written by hand', () => {
  const ASKED: [string, string][] = [
    ['für elise', 'elise'],
    ['mountain king', 'grieg'],
    ['turkish march', 'mozart'],
    ['gymnopedie', 'satie'],
  ];
  for (const [words, id] of ASKED)
    it(`"${words}": the one by hand comes first, the others are its versions`, async () => {
      const [first] = (await lib.find(words)).found;
      assert.equal(first.piece.id, id);
      assert.equal(first.versions[0].id, id);
      assert.equal(first.versions[1].id, HAND[id].of);
      assert.equal(first.piece.work, first.versions[1].work);
      assert.equal(first.piece.title, first.versions[1].title);
    });

  it('are told of without the library, and have the figure of their own notes', async () => {
    const none = pieces(library(async () => assert.fail('nothing may be loaded')));
    for (const [id, { title, by, born, died, of, source }] of Object.entries<any>(HAND)) {
      const piece = await none.about(id);
      assert.deepEqual([piece.id, piece.title, piece.by], [id, title, by]);
      assert.ok(source.startsWith('https://www.mutopiaproject.org/'));
      const twin = await library(fromDisk).about(of);
      assert.deepEqual([twin?.title, twin?.by, twin?.born, twin?.died], [title, by, born, died]);
      // when the rules in look.js change, these are the numbers for hand.js
      const { a, hues } = look(SONGS[id]),
        short = (list: number[]) => list.map((x) => +x.toFixed(4) + 0);
      const own = { kind: a.name, p: a.p, q: short(a.q), e: short(a.e), d: short(a.d), hues: short(hues) };
      assert.deepEqual(piece.figure, own, `${id}: ${JSON.stringify(own)}`);
    }
  });

  it('stand in the place of the same work among the tips and among those that are alike', async () => {
    const twins = Object.values<any>(HAND).map((piece) => piece.of);
    const seen = new Set();
    for (let day = 0; day < 23; day++) for (const { id } of await lib.tips(day)) seen.add(id);
    assert.ok(Object.keys(HAND).filter((id) => seen.has(id)).length >= 3);
    for (const id of twins) assert.ok(!seen.has(id));
    const alike = await lib.more('elise');
    assert.equal(alike.length, 6);
    assert.ok(!alike.some((piece: any) => piece.id === 'elise' || piece.id === HAND.elise.of));
  });

  it('are not put before a version that somebody has asked for', async () => {
    const [first] = (await lib.find('für elise guitar')).found;
    if (first) assert.ok(first.versions.length < 5);
  });
});

describe('a small figure', () => {
  it('is there for every kind of drawing, on nothing, and the same every time', async () => {
    const seen = new Set<string>();
    for (let day = 0; day < 23 && seen.size < 7; day++)
      for (const { figure } of await lib.tips(day)) {
        if (seen.has(figure.kind)) continue;
        seen.add(figure.kind);
        for (const size of [46, 92, 128]) {
          const picture = engrave(figure, size);
          assert.equal(picture.length, size * size * 4);
          const inked = picture.filter((x: number, i: number) => i % 4 === 3 && x > 40).length / (size * size);
          assert.ok(inked > 0.05 && inked < 0.8, `${figure.kind} at ${size}: ${inked}`);
          // nothing touches the edge, or it would look cut off
          for (let i = 0; i < size; i++)
            for (const at of [i, (size - 1) * size + i, i * size, i * size + size - 1])
              assert.equal(picture[4 * at + 3], 0);
        }
        assert.deepEqual(engrave(figure, 64), engrave(figure, 64));
        const colours = engrave(figure, 64, true);
        assert.ok(
          colours.some(
            (x: number, i: number) => i % 4 === 0 && colours[i + 3] > 200 && Math.abs(x - colours[i + 2]) > 60,
          ),
          figure.kind,
        );
      }
    assert.equal(seen.size, 7);
  });
});
