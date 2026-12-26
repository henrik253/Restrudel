// library.ts — the pieces a visitor can look for: about 3,850 openings of free scores, as notes (../../public/library/).
// Where they come from and how the files are made: library/README.md at the top of the repository.
//
//   find(text)   the works that fit to what somebody has typed, best first
//   about(id)    what is known of a piece without its notes
//   open(id)     a piece as a score of this page, with its code
//   more(id)     six pieces that are like it
//   tips(day)    eight pieces for a day, the same for everybody
//   size()       how many pieces there are
//   spotted()    which letters of a title fit to what somebody has typed
//
// Pure: no DOM. The index has 140 KB on its way to the page and loads when find or more is called for the first time, also
// with an empty text: find('') makes everything ready before the first letter. The tips have a file of their own, and a
// piece that is one of them opens without the index.
import type { Score, ScoreNote } from './score.ts';
import { writeCode } from './write.js';

/** What the numbers of a drawing are called in look.js: enough to draw the figure of a piece before its notes are here. */
export interface Figure {
  kind: string;
  p: number;
  q: number[];
  e: number[];
  d: number[];
  hues: [number, number];
}

export interface Piece {
  id: number;
  title: string;
  by: string;
  born: number;
  died: number;
  /** For whom it is written: "violin and piano". */
  whom: string;
  /** Pieces with the same number are versions of one work. */
  work: number;
  meter: string;
  bars: number;
  bpm: number;
  /** The home tone, 0 is C. */
  key: number;
  minor: boolean;
  rounds: number;
  figure: Figure;
}

/** One work, and its versions that fit to the words. The first one fits best. */
export interface Found {
  piece: Piece;
  versions: Piece[];
}

/** A score of this page that knows where it is from. */
export interface Opened extends Score {
  id: number;
  title: string;
  by: string;
  rounds: number;
  fifths: number;
  key: number;
  minor: boolean;
  lines: { name: string; sound: string }[];
  /** For every note the number of its line. */
  line: number[];
  /** The page of the person who has typed the notes. A place to name, not one to load anything from. */
  source: string;
}

// ---------------------------------------------------------------- the files (library/build.mjs writes them)

interface Columns {
  /** name, born, died, and how else people write it */
  composers: [string, number, number, string?][];
  meters: string[];
  whom: string[];
  kinds: string[];
  /** The first colour of every home tone. */
  home: number[];
  /** For every kind of figure the smallest and the largest value of its twelve numbers. */
  ranges: Record<string, [number, number][]>;
  id: number[];
  title: string[];
  by: number[];
  work: number[];
  meter: number[];
  bars: number[];
  bpm: number[];
  for: number[];
  /** 0 to 11, and 12 more in a minor key. */
  key: number[];
  rounds: number[];
  kind: number[];
  /** The numbers of a figure, one sign each: 64 steps between the smallest and the largest. */
  figure: string[];
  petals: number[];
  hue: number[];
}
interface Index extends Columns {
  /** How many pieces stand in each file of notes, in the order of the index. */
  files: number[];
  /** Other names of each work, by which somebody may look for it. */
  also: string[];
  /** Ten times how well a piece is liked. */
  liked: number[];
}
interface Tips extends Columns {
  /** The file of notes and the place in it. */
  at: [number, number][];
  /** How many pieces the whole library has. */
  size: number;
}
interface Notes {
  id: number;
  user: number;
  fifths: number;
  lines: [string, string][];
  /** Similar pieces: their places in the index. */
  more: number[];
  /** For every line: steps in time, lengths, steps in pitch (the first one from 60), loudness, voices. */
  notes: [number[], number[], number[], number[], number[]][];
}

const DAY = 8; // so many tips

const SIGNS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function figureOf(c: Columns, i: number): Figure {
  const kind = c.kinds[c.kind[i]],
    signs = c.figure[i],
    from = c.home[c.key[i] % 12];
  let k = 0;
  const all = c.ranges[kind].map(([a, b]) => (a === b ? a : a + ((b - a) * SIGNS.indexOf(signs[k++])) / 63));
  return {
    kind,
    p: c.petals[i],
    q: all.slice(0, 4),
    e: all.slice(4, 8),
    d: all.slice(8),
    hues: [from, from + c.hue[i]],
  };
}

function pieceOf(c: Columns, i: number): Piece {
  const [by, born, died] = c.composers[c.by[i]];
  return {
    id: c.id[i],
    title: c.title[i],
    by,
    born,
    died,
    whom: c.whom[c.for[i]],
    work: c.work[i],
    meter: c.meters[c.meter[i]],
    bars: c.bars[i],
    bpm: c.bpm[i],
    key: c.key[i] % 12,
    minor: c.key[i] > 11,
    rounds: c.rounds[i],
    figure: figureOf(c, i),
  };
}

/** Beats in a bar: 6/8 is counted in two, 3/8 is one and a half quarter notes. */
export function beatOf(meter: string): number {
  const [over, under] = meter.split('/').map(Number);
  return under >= 8 && over > 3 && over % 3 === 0 ? over / 3 : (over * 4) / under;
}

/** [73, 3, 40, 1] → 73, 73, 73, 40 */
function spread(runs: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < runs.length; i += 2) for (let n = runs[i + 1]; n > 0; n--) out.push(runs[i]);
  return out;
}

function scoreOf(piece: Piece, { user, fifths, lines, notes }: Notes): Opened {
  const all: { note: ScoreNote; line: number }[] = [];
  notes.forEach(([gaps, longs, steps, louds, voices], line) => {
    const [gap, long, loud, voice] = [gaps, longs, louds, voices].map(spread);
    let at = 0,
      p = 60;
    steps.forEach((step, i) => {
      at += gap[i];
      p += step;
      all.push({ note: [at, long[i], p, loud[i], voice[i] === 0 ? 1 : 0, voice[i]], line });
    });
  });
  all.sort((a, b) => a.note[0] - b.note[0] || a.note[2] - b.note[2] || a.line - b.line);
  const { id, title, by, bars, bpm, rounds, key, minor } = piece;
  return writeCode({
    id,
    title,
    by,
    bars,
    beat: beatOf(piece.meter),
    bpm,
    rounds,
    fifths,
    key,
    minor,
    lines: lines.map(([name, sound]) => ({ name, sound })),
    line: all.map((x) => x.line),
    notes: all.map((x) => x.note),
    source: `https://musescore.com/user/${user}/scores/${id}`,
  });
}

// ---------------------------------------------------------------- words

/** Small letters without accents. "ue" is what people type who have no ü, so both are a u. */
function plain(text: string): string {
  let t = text.toLowerCase().replace(/([a-g])\s?[#♯]/g, '$1 sharp ');
  if (/[^ -~]/.test(t))
    t = t
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[ßøłæ♭’]/g, (c) => LETTERS[c]);
  return t.replace(/([aou])e/g, '$1').replace(/'s\b/g, '');
}
const LETTERS: Record<string, string> = { ß: 'ss', ø: 'o', ł: 'l', æ: 'a', '♭': ' flat ', '’': "'" };

// One word for the same thing in several languages. The names of single works stand in the index.
const SAME: Record<string, string> = Object.create(null);
for (const row of `symphony sinfonie sinfonia symphonie simfonia
  sonata sonate sonaten sonatas
  concerto konzert concierto concertos
  waltz walzer valse vals valzer waltzes
  minuet menuett menuet minuetto menuetto minueto
  prelude praludium preludio praludien preludes preludium
  fugue fuga fuge
  march marsch marche marcha marcia
  dance tanz danse danza dances tanze
  lullaby wiegenlied berceuse nana
  etude study estudio studie studio etudes
  canon kanon cannon
  overture ouverture obertura
  mass messe misa missa
  christmas weihnachten navidad noel natale
  minor moll
  major dur
  op opus
  k kv
  1 first erste primera
  2 second zweite segunda
  3 third dritte tercera
  4 fourth vierte cuarta
  5 fifth funfte quinta
  6 sixth sechste sexta
  7 seventh siebte septima
  8 eighth achte octava
  9 ninth neunte novena
  2 ii
  3 iii
  4 iv
  6 vi
  7 vii
  8 viii
  9 ix`.split('\n')) {
  const [name, ...others] = row.trim().split(/\s+/).map(plain);
  for (const other of others) SAME[other] = name;
}
// Words that somebody types or leaves out without thinking. They need not be there.
const SMALL = new Set(
  `a an and the of in for by to on from with at s no nr number num op piece song music score sheet mvt movement satz theme
  der die das und fur von le la les el los de des du di del der il lo e y et major`.split(/\s+/),
);
const CATALOGUE = new Set('op bwv k rv hwv d s woo b hob twv wwv anh'.split(' '));

/**
 * "Prélude Op.28 No.4, the 5th" → prelude op op28 28 no 4 the 5. A number of a catalogue is one word with its letters.
 * asked: these are the words of a visitor. Who asks for op 28 wants op28, and not every 28.
 */
function wordsOf(text: string, asked = false): string[] {
  const raw = (plain(text).match(/[a-z]+|\d+/g) ?? []).map((w) => SAME[w] ?? w),
    out: string[] = [];
  raw.forEach((w, i) => {
    if (w[0] > '9') {
      if (/^(st|nd|rd|th)$/.test(w) && raw[i - 1] <= '9999') return; // the 5th
      if (!asked || !CATALOGUE.has(w) || !(raw[i + 1] <= '9999')) out.push(w);
      return;
    }
    const sign = CATALOGUE.has(raw[i - 1]);
    if (sign) out.push(raw[i - 1] + w);
    if (!asked || !sign) out.push(w);
  });
  return out;
}

/** How a word sounds, more or less: for those who have only heard the name. Tschaikowski, Czajkowsky → tchaikovski */
const sound = (word: string) =>
  word
    .replace(/tsch|cz/g, 'tch')
    .replace(/sch/g, 'sh')
    .replace(/th/g, 't')
    .replace(/ph/g, 'f')
    .replace(/ck/g, 'k')
    .replace(/c(?=[aoulrt]|$)/g, 'k')
    .replace(/w/g, 'v')
    .replace(/[yj]/g, 'i')
    .replace(/(.)\1/g, '$1');

/** Does the word begin with what was asked, if one letter may be wrong, missing, too much, or in the wrong place? */
export function nearly(asked: string, word: string): boolean {
  let i = 0;
  while (i < asked.length && asked[i] === word[i]) i++;
  if (i >= asked.length) return true;
  const rest = asked.slice(i + 1);
  return (
    word.startsWith(rest, i + 1) ||
    word.startsWith(rest, i) ||
    word.startsWith(asked.slice(i), i + 1) ||
    (asked[i] === word[i + 1] && asked[i + 1] === word[i] && word.startsWith(asked.slice(i + 2), i + 2))
  );
}

// The words as they stand on the page, each with its place
const WORD = /[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*|\d+/gu;

/**
 * For every text the places that fit to what was typed, as [from, to]: the page underlines them. A word with a slip in
 * it fits to a whole word that sounds nearly like it, but only when no other word fits better.
 */
export function spotted(texts: string[], typed: string): [from: number, to: number][][] {
  const all = wordsOf(typed, true),
    must = all.filter((w) => !SMALL.has(w)),
    last = /\s$/.test(typed) ? '' : all[all.length - 1],
    words = texts.map((text) =>
      [...text.matchAll(WORD)].map(({ 0: word, index }) => ({ word, from: index, to: index + word.length })),
    ),
    known = (word: string) => SAME[plain(word)] ?? plain(word),
    out: [number, number][][] = texts.map(() => []);
  for (const asked of all) {
    const begins = asked === last || asked[0] > '9',
      small = must.length > 0 && SMALL.has(asked),
      [, sign, number] = asked.match(/^([a-z]+)(\d+)$/) ?? [];
    let found = false;
    const take = (text: number, from: number, to: number) => {
      out[text].push([from, to]);
      found = true;
    };
    words.forEach((list, text) =>
      list.forEach(({ word, from, to }, i) => {
        const next = list[i + 1];
        if (sign) {
          // Op. 27: the sign and its number, or as much of it as is there
          if (
            known(word) === sign &&
            next &&
            (next.word === number || (asked === last && next.word.startsWith(number)))
          )
            take(text, from, next.from + number.length);
        } else if (known(word) === asked) take(text, from, to);
        else if (!small && begins && plain(word).startsWith(asked)) {
          let n = 1;
          while (plain(word.slice(0, n)).length < asked.length) n++;
          take(text, from, from + n);
        } else if (!small && begins && known(word).startsWith(asked)) take(text, from, to);
      }),
    );
    if (found || small || sign || asked.length < 4 || asked[0] <= '9') continue;
    words.forEach((list, text) =>
      list.forEach(({ word, from, to }) => {
        if (nearly(sound(asked), sound(known(word)))) take(text, from, to);
      }),
    );
  }
  // in order, and what lies over each other becomes one
  return out.map((list) => {
    const one: [number, number][] = [];
    for (const [from, to] of list.sort((a, b) => a[0] - b[0])) {
      const before = one[one.length - 1];
      if (before && from <= before[1]) before[1] = Math.max(before[1], to);
      else one.push([from, to]);
    }
    return one;
  });
}

// ---------------------------------------------------------------- looking for a piece

// How much it counts where a word was found: in the title, as the name of the composer, as another name, as an instrument.
const PLACE = [1, 1.15, 0.9, 0.6];
const EXACT = 1,
  BEGINS = 0.9,
  NEARLY = 0.7;
const LIKED = 0.035, // what a point of liking counts beside a word that fits
  WHOLE = 0.05; // every word of the title was asked for

interface Shelf {
  index: Index;
  words: string[];
  /** The same words as they sound. */
  sounds: string[];
  /** For every word: the pieces, each with the place where the word stands (piece * 4 + place). */
  where: number[][];
  /** For every piece the words of its title up to the first comma or bracket, without the small ones. */
  names: string[][];
}

/** Makes the thing with this number only once, and only when somebody asks for it. */
function once<T>(make: (i: number) => T): (i: number) => T {
  const kept: T[] = [];
  return (i) => (kept[i] ??= make(i));
}

/** Long work in portions of eight milliseconds: a weak phone goes on moving while the words are put in order. */
function portions() {
  let since = performance.now();
  return {
    full: () => performance.now() - since > 8,
    next: () =>
      new Promise<void>((go) => {
        setTimeout(() => {
          since = performance.now();
          go();
        });
      }),
  };
}

async function shelve(index: Index): Promise<Shelf> {
  const portion = portions(),
    where = new Map<string, number[]>(),
    by = once((i) => wordsOf(index.composers[i].filter((x) => typeof x === 'string').join(' '))),
    whom = once((i) => wordsOf(index.whom[i])),
    also = once((i) => wordsOf(index.also[i]));
  const put = (word: string, piece: number, place: number) => {
    const list = where.get(word);
    if (!list) where.set(word, [piece * 4 + place]);
    // the places come in the order of their weight; the first one counts
    else if (list[list.length - 1] >> 2 !== piece) list.push(piece * 4 + place);
  };
  const names: string[][] = [];
  for (const [i, title] of index.title.entries()) {
    for (const w of by(index.by[i])) put(w, i, 1);
    for (const w of wordsOf(title)) put(w, i, 0);
    for (const w of also(index.work[i])) put(w, i, 2);
    for (const w of whom(index.for[i])) put(w, i, 3);
    names.push(wordsOf(title.split(/[,(:]/)[0], true).filter((w) => !SMALL.has(w)));
    if (portion.full()) await portion.next();
  }
  const words = [...where.keys()].sort(),
    sounds: string[] = [];
  for (const word of words) {
    sounds.push(sound(word));
    if (portion.full()) await portion.next();
  }
  return { index, words, sounds, where: words.map((w) => where.get(w) as number[]), names };
}

/** For every piece how well one word fits, 0 if not at all. */
function fits(shelf: Shelf, asked: string, last: boolean, loose: boolean): Float32Array {
  const out = new Float32Array(shelf.index.id.length),
    take = (k: number, how: number) => {
      for (const x of shelf.where[k]) out[x >> 2] = Math.max(out[x >> 2], how * PLACE[x & 3]);
    };
  // a single letter or a number is a beginning only while it is being typed
  const begins = last || (asked.length > 1 && asked[0] > '9'),
    like = loose && asked.length > 3 && asked[0] > '9' ? sound(asked) : '';
  shelf.words.forEach((word, k) => {
    if (word === asked) take(k, EXACT);
    else if (begins && word.startsWith(asked)) take(k, BEGINS);
    else if (like && nearly(like, shelf.sounds[k])) take(k, NEARLY);
  });
  return out;
}

/** The works that fit, best first: of each the numbers of its versions that fit, best first. */
function search(shelf: Shelf, text: string): number[][] {
  const all = wordsOf(text, true),
    must = all.filter((w) => !SMALL.has(w)),
    asked = must.length ? must : all,
    small = must.length ? all.filter((w) => SMALL.has(w)) : [],
    typing = !/\s$/.test(text), // the last word may not be complete
    short = asked.join('').length < 3, // half of all pieces fit, and no title is meant yet
    { liked, work } = shelf.index;
  if (!asked.length) return [];
  for (const loose of [false, true]) {
    const each = asked.map((w) => fits(shelf, w, typing && w === all[all.length - 1], loose)),
      extra = small.map((w) => fits(shelf, w, false, false)),
      works = new Map<number, { best: number; versions: [piece: number, points: number][] }>();
    for (let i = 0; i < liked.length; i++) {
      if (!each.every((f) => f[i] > 0)) continue;
      const points =
        each.reduce((sum, f) => sum + f[i], 0) / each.length +
        extra.filter((f) => f[i] > 0).length * 0.02 +
        (LIKED * liked[i]) / 10;
      const name = short ? [] : shelf.names[i],
        whole = name.length > 0 && name.every((w) => asked.some((a) => w.startsWith(a)));
      let one = works.get(work[i]);
      if (!one) works.set(work[i], (one = { best: 0, versions: [] }));
      one.best = Math.max(one.best, points + (whole ? WHOLE : 0));
      one.versions.push([i, points]);
    }
    if (works.size)
      return [...works.values()]
        .sort((a, b) => b.best - a.best)
        .map(({ versions }) => versions.sort((a, b) => b[1] - a[1]).map(([i]) => i));
  }
  return [];
}

// ---------------------------------------------------------------- the library

// no-cache: the browser asks each time whether its copy is still the right one. The files belong together.
const fetched = async (name: string): Promise<unknown> => {
  const resp = await fetch(`/library/${name}`, { cache: 'no-cache' });
  if (!resp.ok) throw new Error(`${name}: HTTP ${resp.status}`);
  return resp.json();
};

/** Days since 1970, the same everywhere on earth. */
export const today = () => Math.floor(Date.now() / 86_400_000);

/** get: loads one of the files. The tests read them from the disk. */
export function library(get: (name: string) => Promise<unknown> = fetched) {
  const kept = new Map<string, Promise<unknown>>();
  /** Every file is loaded once. After an error the next one who asks tries again. */
  const load = <T>(name: string): Promise<T> => {
    let file = kept.get(name);
    if (!file) {
      file = get(name);
      kept.set(name, file);
      file.catch(() => kept.delete(name));
    }
    return file as Promise<T>;
  };
  let shelf: Promise<Shelf> | null = null;
  const indexed = () => load<Index>('index.json');
  const shelved = () => {
    if (!shelf) {
      const one = indexed().then(shelve);
      one.catch(() => {
        if (shelf === one) shelf = null;
      });
      shelf = one;
    }
    return shelf;
  };

  /** Where a piece stands: what the index or the tips know of it, and where its notes are. */
  async function place(id: number): Promise<{ piece: Piece; file: number; at: number } | null> {
    if (!kept.has('index.json') && kept.has('tips.json')) {
      const tips = await load<Tips>('tips.json').catch(() => null),
        i = tips ? tips.id.indexOf(id) : -1;
      if (tips && i >= 0) return { piece: pieceOf(tips, i), file: tips.at[i][0], at: tips.at[i][1] };
    }
    const index = await indexed(),
      i = index.id.indexOf(id);
    if (i < 0) return null;
    let file = 0,
      at = i;
    while (at >= index.files[file]) at -= index.files[file++];
    return { piece: pieceOf(index, i), file, at };
  }

  /**
   * A piece and its notes. When there are other notes than the index says, the library was built again while this page
   * was open. Then everything is loaded anew, once.
   */
  async function withNotes(id: number): Promise<{ piece: Piece; notes: Notes } | null> {
    for (let anew = false; ; anew = true) {
      const found = await place(id);
      if (!found) return null;
      const list = await load<Notes[]>(`${found.file}.json`).catch((error) => {
        // for a file that is gone the server sends its start page. By the name: Strudel puts a SyntaxError of its own in
        // the place of the one that everybody has
        if (error?.name === 'SyntaxError') return [];
        throw error;
      });
      const notes = list[found.at];
      if (notes?.id === id) return { piece: found.piece, notes };
      if (anew) throw new Error(`the notes of ${id} are not where they should be`);
      kept.clear();
      shelf = null;
    }
  }

  return {
    /**
     * The works that fit to the words, best first; at most so many. pieces and works: how many there are in all. The
     * text is what stands in the field, unfinished words too. Nothing found is an empty list.
     */
    async find(text: string, most = 7): Promise<{ found: Found[]; works: number; pieces: number }> {
      const s = await shelved(),
        works = search(s, text);
      const found = works.slice(0, most).map((versions) => {
        const pieces = versions.map((i) => pieceOf(s.index, i));
        return { piece: pieces[0], versions: pieces };
      });
      return { found, works: works.length, pieces: works.reduce((sum, versions) => sum + versions.length, 0) };
    },

    /** What the index knows of the piece. null: there is none with this number. */
    about: async (id: number): Promise<Piece | null> => (await place(id))?.piece ?? null,

    /** The piece as a score with its code. null: there is none with this number. */
    async open(id: number): Promise<Opened | null> {
      const found = await withNotes(id);
      return found && scoreOf(found.piece, found.notes);
    },

    /** Six pieces that sound like this one. */
    async more(id: number): Promise<Piece[]> {
      const found = await withNotes(id),
        index = await indexed();
      return found ? found.notes.more.map((k) => pieceOf(index, k)) : [];
    },

    /** Eight pieces for a day. */
    async tips(day = today()): Promise<Piece[]> {
      const list = await load<Tips>('tips.json'),
        days = Math.floor(list.id.length / DAY),
        hand = ((day % days) + days) % days;
      return Array.from({ length: DAY }, (_, k) => pieceOf(list, hand * DAY + k));
    },

    /** How many pieces there are. The small file of the tips knows it. */
    size: async (): Promise<number> => (await load<Tips>('tips.json')).size,
  };
}

export const { find, about, open, more, tips, size } = library();
