// works.mjs: which pieces are the same work, which one of them comes first, for whom it is written, and which other
// pieces somebody may like who likes this one.
import { plain } from './titles.mjs';

const sum = (list) => list.reduce((a, b) => a + b, 0);

// ---------------------------------------------------------------- the same work

/** "Nocturnes Op.9 No.2" -> "op 9 2"; what several catalogues say is not mixed. */
export function catalogue(...texts) {
  for (const text of texts) {
    const t = ` ${plain(text ?? '')} `;
    for (const [name, pattern] of [
      ['bwv anh', / bwv anh (\d+)[a-z]? /],
      ['bwv', / bwv (\d+)[a-z]? /],
      ['k', / k(?:v)? ?(\d{1,3})[a-z]? /],
      ['rv', / rv ?(\d+)[a-z]? /],
      ['hwv', / hwv ?(\d+)[a-z]? /],
      ['d', / d ?(\d{2,3}) /],
      ['woo', / woo ?(\d+(?: (?:no )?\d+)?) /],
      ['hob', / hob ([ivx]+[a-z]*(?: [a-z\d]+)?) /],
      ['buxwv', / buxwv ?(\d+) /],
      ['twv', / twv ?([\da-z]+ [a-z\d]+) /],
      ['op', / op(?:us)? ?(\d+)[a-z]?(?: ?(?:no|nr|n) ?(\d+))? /],
      ['s', / s ?(\d{2,3}) /],
      ['b', / b (\d{2,3}) /],
    ]) {
      const m = t.match(pattern);
      if (m) return { name, number: m[1].replace(/ no /, ' '), part: m[2] ?? '' };
    }
  }
  return null;
}

/** Two pieces with these numbers cannot be one work. */
const apart = (a, b) =>
  a && b && a.name === b.name && (a.number !== b.number || (a.part && b.part && a.part !== b.part));

// words that say what kind of piece it is, but not which one
const KINDS = new Set(
  `sonata sonate sonatina prelude praeludium praludium praeambulum preambulum preludio preludium fugue fuga fuge minuet
  menuet menuett minuetto minuett waltz valse
  walzer etude study studio estudio caprice nocturne mazurka polonaise chorale choral concerto konzert symphony sinfonia
  sinfonie symphonie invention inventio allegro andante adagio largo presto vivace moderato allegretto rondo gavotte
  bourree gigue jig giga sarabande sarabanda allemande courante corrente aria air duet duett duo trio quartet quintet
  motet mass missa kyrie gloria credo sanctus benedictus agnus dei magnificat psalm hymn song lied march marsch marche
  dance danse tanz theme tema variations variation fantasia fantasie toccata canon kanon ricercar pavane pavan galliard
  lesson exercise piece pieces suite partita movement mov mvt satz part act op no nr in for from and the a an of by to
  de la le und fur piano violin viola cello flute guitar organ choir satb solo easy major minor flat sharp dur moll b c d
  e f g h i ii iii iv v vi vii viii ix x scherzo impromptu ballade romance romanze serenade serenata intermezzo bagatelle
  ecossaise german french english little small first second third 1st 2nd 3rd untitled anonymous full score overture ouverture
  introduction finale final scene chorus excerpt movement cadenza interlude`.split(/\s+/),
);
const said = (title) => plain(title).split(' ').filter((w) => !KINDS.has(w) && !/^\d+$/.test(w) && w.length > 2);

// words that say nothing about the piece, only about this version of it
const VERSION = new Set(
  `a an and another arr arranged arrangement as band beginner beginners by easier easy ensemble excerpt excerpts for from
  full in instruments intermediate mixed of on original played score short simple simplified solo the theme to two three
  four five six seven version with piano violin viola cello flute guitar organ clarinet saxophone trumpet horn trombone tuba
  euphonium bassoon oboe harp recorder recorders accordion kalimba ukulele marimba vibraphone string strings duet duo trio quartet
  quintet orchestra choir voice voices satb soprano alto tenor bass major minor maj min dur moll flat sharp c d e f g h b no
  nr op bwv k rv hwv woo liszt busoni balakirev brass`.split(/\s+/),
);
/** "Canon in D major" and "Canon in D (string quartet)" say the same; "Minuet" alone says nothing. */
function sayings(title, by, number) {
  if (/Pachelbel/.test(by) && /canon/i.test(title) && !/variation/i.test(title)) return 'canon';
  const short = title.replace(/\([^()]*\)/g, ' ');
  if (said(short).length > 1) title = short;
  const words = plain(title).split(' ').filter((w) => !VERSION.has(w) && !VERSION.has(w.replace(/s$/, ''))), // "for three pianos"
    own = said(words.join(' ')).length;
  return number || own ? [...new Set(words)].sort().join(' ') : '';
}

/** The steps of the upper edge of every line, cut into pieces of six: they stay the same in every key. */
function tunes({ notes, lines, line }) {
  const out = new Set();
  lines.forEach((_, k) => {
    const top = new Map();
    notes.forEach(([at, , p], i) => {
      if (line[i] === k && p >= 0 && !(top.get(at) >= p)) top.set(at, p);
    });
    const upper = [...top.entries()].sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    // a repeated tone may be a tie in another version
    const tones = upper.filter((p, i) => p !== upper[i - 1]),
      steps = tones.slice(1).map((p, i) => p - tones[i]);
    for (let i = 0; i + 6 <= steps.length && i < 40; i++) {
      const six = steps.slice(i, i + 6);
      if (new Set(six.map(Math.abs)).size > 2) out.add(six.join());
    }
  });
  return out;
}

/** Gives every piece the number of its work: pieces = [{ title, work, by, score }]. */
export function sameWorks(pieces) {
  const root = pieces.map((_, i) => i),
    find = (i) => (root[i] === i ? i : (root[i] = find(root[i])));
  const tune = pieces.map((p) => tunes(p.score)),
    number = pieces.map((p) => catalogue(p.title, p.work)),
    words = pieces.map((p) => said(p.title).sort().join(' ')),
    title = pieces.map((p, i) => sayings(p.title, p.by, number[i])),
    printed = pieces.map((p) => catalogue(p.title)), // the number that stands in the title itself
    bare = title.map((t, i) => t.split(' ').filter((w) => !printed[i] || !`${printed[i].number} ${printed[i].part}`.split(' ').includes(w)).join(' ')),
    known = [...number]; // the number of a whole work: two pieces with different numbers never meet over a third one
  const join = (a, b, sure = false) => {
    const [x, y] = [find(a), find(b)];
    if (x === y || (apart(known[x], known[y]) && !sure)) return;
    root[x] = y;
    known[y] ??= known[x];
    if (known[x]?.part && !known[y].part) known[y] = known[x];
  };
  const byComposer = Map.groupBy(
    pieces.map((_, i) => i),
    (i) => pieces[i].by,
  );
  for (const group of byComposer.values()) {
    const called = new Map();
    for (const i of group)
      if (title[i] && !called.has(title[i])) called.set(title[i], i);
      else if (title[i]) join(i, called.get(title[i]));
    // "Largo from the New World" has no number. When only one work with a number is called that, it is this one
    const numbered = new Map();
    for (const i of group) if (printed[i] && said(bare[i]).length) numbered.set(bare[i], (numbered.get(bare[i]) ?? new Set()).add(find(i)));
    for (const i of group) {
      const only = printed[i] ? [] : [...new Set([...(numbered.get(bare[i]) ?? [])].map(find))];
      if (only.length === 1) join(i, only[0]);
    }
    const where = new Map();
    for (const i of group) for (const t of tune[i]) where.set(t, [...(where.get(t) ?? []), i]);
    const shared = new Map();
    for (const list of where.values())
      if (list.length < 40)
        for (let a = 0; a < list.length; a++)
          for (let b = a + 1; b < list.length; b++) {
            const key = list[a] * 1e5 + list[b];
            shared.set(key, (shared.get(key) ?? 0) + 1);
          }
    for (const [key, n] of shared) {
      const a = Math.floor(key / 1e5),
        b = key % 1e5,
        part = n / Math.min(tune[a].size, tune[b].size);
      const same = words[a] && words[a] === words[b];
      if (apart(number[a], number[b]) && !(same && part > 0.8)) continue;
      if ((n >= 4 && part >= 0.45) || (n >= 2 && part >= 0.15 && same)) join(a, b, same && part > 0.8);
    }
  }
  return pieces.map((_, i) => find(i));
}

// ---------------------------------------------------------------- how good

/** How well a piece is liked. A few ratings say little: they count as if twenty more had been given, of the usual 4.6. */
export function liked({ views, ratings, rating }) {
  const usual = (rating * ratings + 4.6 * 20) / (ratings + 20);
  return Math.log10(1 + views) + 0.6 * Math.log10(1 + ratings) + 1.5 * (usual - 4.7);
}

// ---------------------------------------------------------------- for whom

const COUNT = ['', '', 'two', 'three', 'four', 'five', 'six'],
  many = (name) => (/s$/.test(name) ? name : /ss$/.test(name) ? `${name}es` : `${name}s`);

/** "violin and piano", "choir", "string quartet" ... from the names of the lines. */
export function forWhom(lines) {
  const names = lines.map((x) => x.name.replace(/ \d$/, '')),
    sounds = lines.map((x) => x.sound),
    keyboard = (i) => /hand|middle|pedal/.test(names[i]) || ['piano', 'organ', 'harpsichord'].includes(names[i]);
  const instrument = (sound) =>
    ({ gm_harpsichord: 'harpsichord', gm_orchestral_harp: 'harp', gm_church_organ: 'organ', gm_clavinet: 'clavichord' })[sound] ??
    (/organ/.test(sound) ? 'organ' : /guitar/.test(sound) ? 'guitar' : /epiano|^piano/.test(sound) ? 'piano' : sound.replace('gm_', '').replaceAll('_', ' '));
  const left = [];
  let keys = '';
  const hands = names.filter((n, i) => keyboard(i)).length;
  names.forEach((n, i) => {
    if (keyboard(i)) keys ||= instrument(sounds[i]);
    else if (n !== 'drums') left.push(n);
  });
  const voices = left.filter((n) => /^(soprano|alto|tenor|bass|voice|upper voices|lower voices)$/.test(n) && !/bass/.test(sounds[names.indexOf(n)])),
    others = left.filter((n) => !voices.includes(n));
  const out = [];
  if (voices.length)
    out.push(voices.length > 2 || voices.includes('upper voices') || voices.includes('lower voices') ? 'choir' : voices.length === 2 ? 'two voices' : 'voice');
  if (others.join() === 'violin,violin,viola,cello') out.push('string quartet');
  else if (new Set(others).size > 3 || others.some((n) => /orchestra|winds|timpani/.test(n))) out.push('orchestra');
  else for (const n of new Set(others)) out.push(others.filter((x) => x === n).length > 1 ? `${COUNT[others.filter((x) => x === n).length]} ${many(n)}` : n);
  if (keys) out.push(!out.length && hands > 3 && keys === 'piano' ? 'piano, four hands' : keys);
  if (!out.length) return 'drums';
  return out.length > 1 ? `${out.slice(0, -1).join(', ')} and ${out.at(-1)}` : out[0];
}

// ---------------------------------------------------------------- similar pieces

/** What one hears first, each as a number of about the same weight. */
export function feel({ score, traits: t, born }) {
  const whom = forWhom(score.lines);
  return {
    pace: 1.5 * Math.log2(Math.max(0.5, t.pitched)), // beginnings in a second
    beat: 0.7 * Math.log2(score.bpm / 100),
    mood: t.minor ? 1.3 : 0,
    high: (t.middle - 60) / 9,
    even: 1.6 * t.again + 1.2 * Math.min(1, t.triple),
    full: 0.8 * Math.log2(Math.max(1, t.poly)),
    held: 1.1 * Math.min(1.6, t.hold),
    leap: 1.4 * t.leaps,
    time: (born - 1750) / 90,
    voice: /voice|choir/.test(whom) ? 1.3 : 0,
    whom,
  };
}
const FEELS = ['pace', 'beat', 'mood', 'high', 'even', 'full', 'held', 'leap', 'time', 'voice'];

const ENOUGH = 6, // who is liked so much is not recommended more often for being liked even more
  LIKED = 0.3, // how much a point of liking counts against the distance
  AGAIN = 0.015; // a piece that stands in many lists already steps back: else everything leads to the same twenty

/**
 * Six pieces for every piece. pieces: [{ feel, liked, work, by, title }], the most liked first; only the best version of
 * a work is recommended, and rather one that many people liked.
 */
export function similar(pieces, how = 6) {
  const seen = new Set(),
    pool = [];
  pieces.forEach((p, i) => {
    if (!seen.has(p.work) && pool.length < 2400) pool.push(i);
    seen.add(p.work);
  });
  const called = pieces.map((p) => plain(p.title)),
    named = pieces.map((p) => new Set(said(p.title))),
    // another arrangement or another movement: two words of the name are the same
    akin = (i, j) => pieces[i].by === pieces[j].by && [...named[i]].filter((w) => named[j].has(w)).length > 1,
    cost = pieces.map((p) => LIKED * (ENOUGH - Math.min(ENOUGH, p.liked))),
    times = pieces.map(() => 0);
  return pieces.map((p, i) => {
    const near = pool
      .filter((j) => j !== i && pieces[j].work !== p.work && called[j] !== called[i] && !akin(i, j))
      .map((j) => {
        const q = pieces[j],
          far = sum(FEELS.map((k) => (p.feel[k] - q.feel[k]) ** 2)) + (p.feel.whom === q.feel.whom ? 0 : 0.35);
        return [Math.sqrt(far) + cost[j] + AGAIN * times[j], j];
      })
      .sort((a, b) => a[0] - b[0]);
    const out = [],
      by = new Map(),
      titles = new Set();
    for (const [, j] of near) {
      const q = pieces[j],
        n = by.get(q.by) ?? 0;
      if (n > 1 || titles.has(called[j])) continue;
      by.set(q.by, n + 1);
      titles.add(called[j]);
      times[j]++;
      out.push(j);
      if (out.length === how) break;
    }
    return out;
  });
}
