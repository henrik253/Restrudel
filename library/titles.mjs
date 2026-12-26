// titles.mjs: from what volunteers have typed to a title one can read.
// "Bach - Sonata No. 1 in G minor - BWV1001 - Presto (WIP)" becomes "Sonata No. 1 in G minor, BWV 1001 - Presto".
import { readFileSync } from 'node:fs';

/** Small letters without accents, for comparing. */
export const plain = (text) =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/ø/g, 'o')
    .replace(/æ/g, 'ae')
    .replace(/ł/g, 'l')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

// ---------------------------------------------------------------- letters

// Letters that are left when a text in another alphabet was stored with the wrong code. Nobody can read them again.
const LOST = /[\u0080-\u009f\u00ad]|Ð|Ñ|Ã|Â|Å(?![a-zå])|(?<=\p{Ll})Ä|â€|\ufffd|[^\s]*[æçéèäåã][¸·°»¼½¾¹²³´µ¶¢£¤¥¦§©«¬®¯][^\s]*/u;
const lost = (text) => LOST.test(text);

const SPELL = [
  [/\bdvo.{0,2}.k\b/giu, 'Dvořák'],
  [/&amp;/g, '&'],
  [/&quot;|[“”„«»]|''/g, '"'],
  [/[‘’´`]/g, "'"],
  [/[–—−]/g, ' - '],
  [/ã+(?=[\p{Lu}\d]|$)|ï¼/gu, ' '], // a wide space, a wide bracket
  // a flat or a sharp of which only the first byte is left: "Eâ Major". Only one of the two keys is usual
  [
    /\b([A-G])â(?= (major|minor)\b)/gi,
    (_, tone, mode) => `${tone}-${(/minor/i.test(mode) ? 'CDFG' : 'CF').includes(tone) ? 'sharp' : 'flat'}`,
  ],
  // an accent of its own behind the letter, of which only the first byte is left: "GenevieÌve"
  [/aÌ/g, 'à'],
  [/eÌ(?=[vrnm]e\b)/g, 'è'],
  [/eÌ/g, 'é'],
  // how two people number their scores: a whole opera, and the tunes of old handwritten books ("Waltz. CJF.019")
  [/^DA2017 0*(\d+[a-z]?) (?:- )?/, 'Dido and Aeneas, No. $1: '],
  [/\.?\s[A-Z]{2,4}\d?[./]\d[\d.]*$/, ''],
  // accents as they are typed in TeX
  [/\\'e/g, 'é'],
  [/\\'E/g, 'É'],
  [/\\([aou])(?=\p{Ll}|')/gu, (_, x) => ({ a: 'ä', o: 'ö', u: 'ü' })[x]],
  [/\\ss /g, 'ß '],
  [/\\i\b/g, 'ì'],
  [/_/g, ' '],
  [/::/g, ':'],
  [/\s+/g, ' '],
  [/\bNoct?ures?\b/g, 'Nocturne'],
  [/\bTocc?att?a\b/g, 'Toccata'],
  [/\bSonanta\b/g, 'Sonata'],
  [/\bSym?phon?y\b/g, 'Symphony'],
  [/\bPreulude\b|\bPrelud\b(?= in\b)/g, 'Prelude'],
  [/\bRh?apsody\b/g, 'Rhapsody'],
  [/\bArrang(?:e?ment)\b/g, 'Arrangement'],
  [/\bNutcrac?ker\b/g, 'Nutcracker'],
  [/\bValkryies\b/g, 'Valkyries'],
  [/\bFleigende Holl[aä]nder\b/g, 'fliegende Holländer'],
  [/\bGotterdammerung\b/g, 'Götterdämmerung'],
  [/\bWalkure\b/g, 'Walküre'],
];

/** The same text with no accents and the same number of signs, so that places stay where they are. */
const flat = (text) =>
  [...text]
    .map((c) => {
      const bare = c.normalize('NFKD').replace(/\p{M}/gu, '');
      return bare.length === c.length ? bare : c === 'ø' ? 'o' : c;
    })
    .join('');
/** Takes out what the pattern finds, accents or not. A first group of the pattern stays. */
function cut(text, pattern, by = ' ') {
  let out = '',
    at = 0;
  for (const m of flat(text).matchAll(pattern)) {
    out += text.slice(at, m.index) + (m[1] ?? '') + by;
    at = m.index + m[0].length;
  }
  return out + text.slice(at);
}

// ---------------------------------------------------------------- what does not belong to a title

const WORKSHOP = [
  /\{(?!from)[^}]*\}/gi,
  /\[[^\]]*(?:production|unfinished|score|complete)[^\]]*\]/gi,
  /\((?:wip|unfinished|incomplete|complete|abandoned|work(?:ing)? in progress|draft|preview|fixed|updated?|revised|corrected|finished|contest submission|full|original|real audio|change audio source)!*\)/gi,
  /[-(\s]*\b(?:cello|violin|flute|harp|lute|h\w*si\w*ord) sound\b\)?/gi,
  /\bwip\b/gi,
  /[([]?\bA\s*=\s*4\d\d(?:\s*hz)?\s*[)\]]?/gi,
  /[-+(]*\s*\b(?:with |and )?(?:tablature|tabs?)\b\s*\)?/gi,
  /\s-\s*musescore\b.*$/gi,
  /:\s*fix\b/gi,
  /\(?\b(?:updated sound|under arbeid|this one)\b!?\)?/gi,
  /\bv\d(?:\.\d)?\b(?: - \w\w)?/g,
  /\bmore accurate reproduction than imslp!?/gi,
  /^a part of:/gi,
  /\((?:(?:for|für|pour|para|per) )?(?:piano solo|solo piano|4 hands|full score|satb|ssaa|ttbb)\)/gi,
  /\b(?:(?:for|für|pour|para|per) )?(?:piano solo|solo piano|piano 4 hands|4 hands|full score|sheet music|easy piano|piano score|satb|ssaa|ttbb|sheet)\b/gi,
];

const SIGNS = { bwv: 'BWV', hwv: 'HWV', rv: 'RV', wwv: 'WWV', buxwv: 'BuxWV', fbwv: 'FbWV', swv: 'SWV', woo: 'WoO', wab: 'WAB' };
const NUMBERS = [
  // "Opus 9 No2", "op.9 nr. 2", "Op 9, No 2", "Op. 9/2"
  [/\b(?:opus|op)\b\.?\s*(?:posth?\.?\s*)?(\d+[a-z]?)\s*,?\s*(?:-\s*)?(?:number|numero|nr|no|n|nº|n°|#)[.º°]*\s*(\d+[a-z]?)\b/gi, 'Op. $1 No. $2'],
  [/\b(?:opus|op)\b\.?\s*(\d+[a-z]?)\s*\/\s*(\d+)\b/gi, 'Op. $1 No. $2'],
  [/\b(?:opus|op)\.?\s*(\d+[a-z]?)\b/gi, 'Op. $1'],
  [/(?:\b(?:no|nr|num|number|n)\b[.ºo°]*|#|\bn[º°]\.?)\s*(\d+)\b/gi, 'No. $1'],
  [/\bn(\d{1,2})\b/gi, 'No. $1'],
  // "BWV123 05" and "HWV56N08" are parts of a work
  [
    /\b(bwv|hwv|rv|wwv|buxwv|fbwv|swv|woo|wab)\.?:?\s*(anh\.?\s*)?(\d+[a-z]?(?:\/\d+)?)(?:\s?n0*(\d+)[a-z]?|\s0(\d))?(?!\d)/gi,
    (_, sign, extra, number, a, b) => `${SIGNS[sign.toLowerCase()]} ${extra ? 'Anh. ' : ''}${number.replace(/^0+/, '')}${a || b ? `, No. ${a || b}` : ''}`,
  ],
  [/\b(BWV \d+[a-z]?)\s+anh\b\.?/gi, (_, x) => x.replace('BWV', 'BWV Anh.')],
  [/\btwv\.?\s*(\d+(?::\w+)?)/gi, 'TWV $1'],
  [/\bhob\.?\s*([\dIVX]+[a-z]?(?:[:/]\d+[a-z]?)*)/gi, 'Hob. $1'],
  [/\bk(?:v|v\.|\.)?\s*(\d{1,3}[a-z]?)\b(?!\w)/gi, 'K. $1'],
  // "Symphony No. 9. Mvt.1." is one title and not three sentences
  [/\b(mvt|mov|var|act|vol|pt)\.?\s*(?=[\dIVX]+(?![\p{L}\d]))/giu, (_, x) => `${x[0].toUpperCase()}${x.slice(1).toLowerCase()}${x.length < 4 && !/act/i.test(x) ? '.' : ''} `],
  [/([\p{L}\d])\.(?=\p{Lu}\p{Ll}{2,})/gu, '$1. '],
  [/\.\s+(?=(?:BWV|WWV|BuxWV|HWV|RV|Op\.|K\.|Mvt\.)\s*\d)/g, ', '],
];

// ---------------------------------------------------------------- the composer stands in another place

const rows = readFileSync(new URL('composers.tsv', import.meta.url), 'utf8').trimEnd().split('\n').slice(1).map((l) => l.split('\t'));
// one first name in several languages
const FIRST = [
  'Johann Johannes John Jean Jan Joh',
  'Georg George Georges Geo',
  'Friedrich Frederic Frideric Frederick Friederich Fryderyk Fredrik',
  'Ludwig Ludvig Louis',
  'Franz Francois Francisco Francesco',
  'Pyotr Peter Piotr Pjotr Petr Pyotor Pytor',
  'Ilyich Ilich Iljitsch Illich Ilych Ilyitch',
  'Joseph Josef',
  'Antonio Anton Antonin',
  'Nikolai Nicolai Nikolay',
  'Edvard Edward',
  'Alexander Aleksandr Alexandre',
  'Gioachino Gioacchino',
  'Ruggero Ruggiero',
  'Sigismond Sigismund',
  'Mily Mili',
  'Dmitry Dmitri',
  'Vasily Vasili',
  'Mikhail Michail Mikhael Ivanovich',
  'Carl Karl Charles',
  'Philipp Philip Philippe Ph',
  'Stephen Collins',
  'Hubert Hastings Charles',
  'Antonin Leopold',
  'Villiers Villier',
  'Orlando Orlandus Roland',
  'Amadeus Amade',
  'Sebastian Sebastien',
  'Anatoly Anatoliy Anatol',
].map((l) => l.split(' '));
// first names that are not in the table
const MORE = { 'Joseph Haydn': 'Franz', 'Michael Haydn': 'Johann', 'Niels W. Gade': 'Wilhelm', 'Joseph Barnby': 'Sir', 'Hubert Parry': 'Sir C.' };
// one last name in several spellings
const LAST = {
  Tchaikovsky: '(?:Tch|Tsch|Ch|Cz|Tsj|Tj)a[iyj]+ko[vw]sk[iyj]+',
  Handel: 'H(?:ae?|e)ndel',
  Mussorgsky: 'Mo?u?s+orgs?k[iy]',
  'Rimsky-Korsakov': 'Rimsk[iy][- ]?Kors+ako(?:v|ff|w)',
  'Saint-Saens': '(?:Saint|St\\.?)[- ]?Saens',
  Mendelssohn: 'Mend[a-z]*s+oh?n(?:[\\s-]*Bart?h?oldy)?',
  Strauss: 'Strau(?:s+|ß)',
  Prez: '(?:Des ?)?pre[zs]|Depre[zs]|Prez',
  Scriabin: 'S[ck]r[iy]abine?',
  Kalinnikov: 'Kalin+iko(?:v|ff|w)',
  Balakirev: 'Balakire(?:v|ff|w)|Balakiriv',
  Lasso: 'Lass(?:o|us)',
  Kohler: 'Ko(?:e|)hler',
  Burgmuller: 'Burgmue?ller',
  Praetorius: 'Pr(?:ae|e|a|æ)torius',
  Bortniansky: 'Bortn[iy]?j?ansk[iyj]+',
};
const names = new Map();
/** Patterns for the name of a composer: { last, first (at least one first name or its letter), full (first and last) }. */
function namesOf(composer) {
  if (names.has(composer)) return names.get(composer);
  const words = flat(composer).replace(/ (II|Jr\.|I|of Ghent)$/, '').split(' '),
    also = flat(MORE[composer] ?? '').split(' '),
    last = `(?:${LAST[words.at(-1)] ?? words.at(-1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?:,? (?:Jr|Sr)\\.?)?`,
    known = new Set([...words.slice(0, -1), ...also].filter(Boolean));
  for (const [raw, shown] of rows) if (shown === composer) for (const w of flat(raw).split(' ').slice(0, -1)) known.add(w);
  for (const w of [...known].flatMap((x) => x.split('-'))) {
    known.add(w);
    for (const group of FIRST) if (group.includes(w)) for (const x of group) known.add(x);
  }
  const long = [...known].filter((w) => /^\p{Lu}[\p{L}-]+$/u.test(w)).sort((a, b) => b.length - a.length),
    letters = [...new Set([...known].filter((w) => /^\p{Lu}/u.test(w)).map((w) => w[0]))].join(''),
    small = "(?:von|van|v\\.|di|de|da|del|des|der|d')",
    one = `(?:(?:Rev|Sir|Dr)\\b\\.?|(?:${long.join('|')})\\b\\.?|[${letters}]\\b\\.?|[${letters}]{2,3}\\b)`,
    first = long.length ? `(?:${one}[\\s.-]*(?:(?:${one}|${small})[\\s.-]*)*)` : '(?:\\b\\B)';
  const out = { last, first, full: `(?:${first}|[${letters || '-'}]{1,3}|(?:von|van) )?${last}`, named: `${first}${last}` };
  out.words = new Set([...known, ...words].map(plain));
  names.set(composer, out);
  return out;
}
const YEARS = '(?:\\s*[([]?\\s*\\d{4}\\s*-+\\s*\\d{4}\\s*[)\\]]?)?',
  WRITTEN = '(?:(?:composed |written |music )?(?:by|von|di|de|par|por|af|of)[\\s:]+)';

function withoutName(t, composer) {
  if (/Carolan/.test(composer)) return t.replace(/^(?:Turlough )?(?:O'\s?)?Carolan\s*-\s*/, ''); // "Carolan's Dream" keeps him
  const { last, first, full, named } = namesOf(composer),
    without = (t, source, flags = 'giu') => {
      const now = cut(t, new RegExp(source, flags));
      return /\p{L}{3}|\d/u.test(now) ? now : t; // a title that is nothing but the name
    };
  t = without(t, `[([]\\s*${WRITTEN}?${full}${YEARS}\\s*[)\\]]`); // (Johann Sebastian Bach)
  t = without(t, `[([]\\s*${last},?\\s+${first}${YEARS}\\s*[)\\]]`); // (Liszt Franz)
  t = without(t, `(^|\\s-\\s?|[,:;(/|.]\\s*|\\s)${last},?\\s+${first}(?<=[\\s.:-])${YEARS}`, 'gu'); // Chopin, Frédéric
  t = without(t, `\\b${WRITTEN}?${named}(?:'s?)?(?!\\p{L})${YEARS}`); // by Ludwig van Beethoven
  t = without(t, `\\b(?:composed |written |music )?by[\\s:]+${full}(?!\\p{L})${YEARS}`);
  t = without(t, `(^|\\s-|[,:;(/|.])\\s*${last}(?:'s?)?${YEARS}\\s*(?=$|-\\s|\\s-|[,:;()/|.])`); // between two dashes
  t = without(t, `^\\s*${full}(?:'s?)?${YEARS}[\\s:,-]+(?=\\S)`); // Beethoven's Fifth
  // at the end, but "Variations on a theme of Paganini" keeps him
  if (!new RegExp(`\\b(?:for|of|on|to|an|fur|sur|sobre|about|after|nach|from|Magdalena|(?:tema|theme|thema|motif) de)\\s+${last}\\W*$`, 'iu').test(flat(t)))
    t = without(t, `[\\s,(-]+(?:(?:von|van|de|di)\\s+)?${full}${YEARS}[)\\s.]*$`);
  t = without(t, `\\b${last}(?:'s?)?\\s+(?=(?:sonata|concerto|symphony|prelude|minuet|waltz|suite|fugue|cantata|partita|invention)\\b)`);
  return t;
}

// ---------------------------------------------------------------- putting it together

const SMALL = new Set('a an and as at but by for from in into is it la le les de des du der die das den dem des di del della e el et in la lo los the of on or to und von vom zu zur im with'.split(' '));
const headline = (text) =>
  text
    .toLowerCase()
    .split(' ')
    .map((w, i) => (i && SMALL.has(w) ? w : w.replace(/^([("'[]*)(\p{L})/u, (_, a, b) => a + b.toUpperCase())))
    .join(' ')
    .replace(/\b(bwv|rv|hwv|wwv|ii|iii|iv|vi|vii|viii|ix|xi|xii)\b/gi, (x) => x.toUpperCase());

function tidy(t) {
  for (let i = 0; i < 3; i++)
    t = t
      .replace(/\(\s*[-,;:.+]*\s*\)|\[\s*\]|"\s*"/g, ' ')
      .replace(/\(\s*[-,;:.\s]+/g, '(')
      .replace(/\s+([),.;:])/g, '$1')
      .replace(/\b(for|by|and|arr\.?|von|mit)(?=\s*(?:$|\)|-\s))/gi, ' ') // what was after it has gone
      .replace(/^[\s\-,:;./|)&]+|[\s\-,:;/|(&]+$/g, '')
      .replace(/\s+/g, ' ')
      .replace(/(?:\s*[-,]\s*){2,}/g, ' - ')
      .replace(/ - \(/g, ' (')
      .replace(/(\d|\p{L}{4}|\))\.,/gu, '$1,')
      .replace(/^\(([^()]*)\)$/, '$1');
  // a bracket without its other half
  let open = 0;
  t = [...t].filter((c) => (c === '(' ? ++open : c === ')' ? open-- > 0 || ((open = 0), false) : true)).join('');
  if (open > 0) t = t.replace(/\s*\(([^()]*)$/, (_, x) => (x.length > 3 ? ` (${x})` : ''));
  return t.replace(/(?<!\b(?:op|no|mvt|etc|jr|st|min|maj|mov|\p{L}))\.$/iu, '').trim();
}

// Sets by Bach that some people name by the catalogue alone, "BWV 855: The Well-tempered Clavier Book I - X": the first
// number of the set, what one of its pieces is called, and the keys, capital letters for major
const SETS = [
  [772, 'Invention', 'C c D d Eb E e F f G g A a Bb b'],
  [787, 'Sinfonia', 'C c D d Eb E e F f G g A a Bb b'],
  [806, 'English Suite', 'A a g F e d'],
  [812, 'French Suite', 'd c b Eb G E'],
  [825, 'Partita', 'Bb c a D G e'],
  [846, 'Book 1', 'C c C# c# D d Eb eb E e F f F# f# G g Ab g# A a Bb bb B b'],
  [870, 'Book 2', 'C c C# c# D d Eb d# E e F f F# f# G g Ab g# A a Bb bb B b'],
];
const ROMAN = 'I II III IV V VI VII VIII IX X XI XII XIII XIV XV'.split(' ');
const keyOf = (k) => `${k[0].toUpperCase()}${{ b: '-flat', '#': '-sharp' }[k[1]] ?? ''} ${k[0] < 'a' ? 'major' : 'minor'}`;

/** "BWV 815 French Suite IV Gigue" becomes "French Suite No. 4 in E-flat major, BWV 815: Gigue". */
function numberLast(t) {
  const [, sign, n, rest] = t.match(/^((?:BWV|HWV|RV) (\d+)[a-z]?)[\s:.,-]+(?=\p{L}{3})(.+)$/u) ?? [];
  if (!sign) return t;
  const [first, name, keys] = (/BWV/.test(sign) && SETS.find(([from, , all]) => n >= from && n < from + all.split(' ').length)) || [],
    m = name && rest.match(/^(?:the )?(?:well.tempered clavier(?: book| part)? I{1,2}|english suites?|french suite|partita|invention|sinfonia)[-\s]*(praeludium |fuga )?[IVX]+(?![\p{L}\d])[-\s]*(.*)$/iu);
  if (m) {
    const key = keyOf(keys.split(' ')[n - first]),
      what = /Book/.test(name) ? (/prae/i.test(m[1]) ? 'Prelude' : /fuga/i.test(m[1]) ? 'Fugue' : 'Prelude and Fugue') : `${name} No. ${n - first + 1}`;
    return `${what} in ${key}, ${sign}${/Book/.test(name) ? ` (Well-Tempered Clavier, ${name})` : ''}${m[2] ? `: ${m[2]}` : ''}`;
  }
  const work = rest.match(/^(goldberg variations|musical offering|the art of fugue|magnificat in e-flat major)[-:\s]+(?:\d+ |[A-D] (?=\p{Lu}))?(.+)$/iu);
  if (work) return `${work[1]}, ${sign}: ${work[2]}`;
  return rest.replace(/\b(Con\w+|Suite) ([IVX]+)\b/g, (_, a, b) => `${/^Con/.test(a) ? 'Concerto' : a} No. ${ROMAN.indexOf(b) + 1}`).replace(/(?= - )|$/, `, ${sign}`);
}

const LONG = 90; // signs

export function clean(title, composer) {
  let t = title;
  for (const [from, to] of SPELL) t = t.replace(from, to);
  // a part in another alphabet; often the same stands in brackets in letters one can read
  t = t.replace(/\(([^()]*)\)/g, (all, inside) => (lost(inside) ? ' ' : all));
  t = t
    .split(/\s[-/|]\s/)
    .map((x) => (lost(x) ? (x.match(/\(([^()]*)\)?$/)?.[1] ?? '') : x))
    .filter((x, i, all) => x && !lost(x) && (all.length > 1 || x === t || x.length > 12))
    .join(' - ');
  if (/Gounod/.test(composer)) t = t.replace(/\(?\bBach\s*[-/&]\s*(?:Ch\.? )?Gounod\b\)?/i, '(after Bach)');
  if (/Pachelbel/.test(composer)) t = t.replace(/\bCannon\b/i, 'Canon');
  for (const wrong of WORKSHOP) t = t.replace(wrong, ' ');
  t = t.replace(/\{/g, '(').replace(/\.?\}/g, ')');
  if (!/Schubert/.test(composer)) t = t.replace(/[.,]\s*\(?unfinished\)?\.?\s*$/i, '');
  for (const [from, to] of NUMBERS) t = t.replace(from, to);
  if (/Schubert/.test(composer)) t = t.replace(/\bD\.?\s*(\d{1,3})\b(?!\w)/g, 'D. $1');
  if (/Liszt/.test(composer)) t = t.replace(/\bS\.?\s*(\d{2,3})\b(?!\w)/g, 'S. $1');
  t = tidy(withoutName(tidy(t), composer));
  if (plain(t).split(' ').every((w) => namesOf(composer).words.has(w))) return '';
  const letters = t.replace(/[^\p{L}]/gu, '');
  if (letters.length > 4 && letters === letters.toUpperCase()) t = headline(t);
  else if (letters && letters === letters.toLowerCase()) t = headline(t);
  // one word that shouts, but not SATB, BWV or XVIII
  else
    t = t.replace(/(?<![\p{L}\d])\p{Lu}{4,}(?![\p{L}\d])/gu, (w) => (/^([SATB]+|\p{Lu}+WV|[IVXLC]+)$/u.test(w) ? w : w[0] + w.slice(1).toLowerCase()));
  t = t
    .replace(/ - (?=(?:Op|BWV|K|RV|HWV|WWV|BuxWV|WoO|TWV|D|S|Hob)\.? \d)/g, ', ')
    .replace(/(?<!^\p{L}+|[,;:(]|\b(?:from|of|aus))\s+(?=(?:BWV|RV|HWV|WWV|BuxWV|K\.|D\.|S\.|WoO|TWV) (?:Anh\. )?\d)/gu, ', ')
    .replace(/^((?:BWV|RV|HWV|WWV|BuxWV|WoO|TWV) (?:Anh\. )?\d+[a-z]?(?:\/\d+)?)\.\s+/, '$1, ')
    .replace(/\.,/g, ',');
  t = numberLast(t);
  if (t.length > LONG) {
    const short = t.slice(0, LONG).replace(/[\s,;:(-]*[^\s]*$/, '');
    t = `${short}${short.split('(').length > short.split(')').length ? '…)' : '…'}`;
  }
  return t[0] ? t[0].toUpperCase() + t.slice(1) : '';
}

const NOTHING = /^(untitled|score|title|test|piece|composition|music|song|no title|all parts|\d+|[\da-f]{20,})$/i,
  // what is left without these words and without numbers does not say which piece it is
  BARE = /\b(bwv|hwv|rv|wwv|buxwv|woo|twv|hob|op|opus|no|nr|k|kv|d|s|mvt|mov|anh|aria|air|duet|fuga|fugue|fuge|trio|vals|valse|waltz|mass|study|tune|song|andante|allegro|adagio|tuba|[a-z]|[ivx]+)\b|\d+/g;

/** A title for the page. A reader's own word comes first (pieces.tsv). */
export function titleOf(row, credits = []) {
  const work = clean(row.work ?? '', row.composer);
  for (const raw of [row.title, ...credits, row.work]) {
    const t = clean(raw ?? '', row.composer);
    if (t.length < 3 || NOTHING.test(t)) continue;
    // "Op. 39 No. 9" of the "16 Waltzes, Op. 39"
    if (plain(t) && !plain(t).replace(BARE, '').trim() && plain(work).replace(BARE, '').trim()) {
      const of = plain(work).split(' '),
        number = (x) => x.match(/\b(?:BWV|Op\.|K\.|RV) (?:Anh\. )?\d+/)?.[0];
      if (number(t) && number(t) !== number(work)) return t;
      const rest = t
        .replace(/\b(BWV|HWV|RV|Op\.|K\.|D\.) (?:Anh\. )?\d+[a-z]?/g, '')
        .replace(/[^\s\w./'-]/g, '')
        .trim()
        .split(' ')
        .filter(
          (w, i, all) =>
            !of.some((x) => x === plain(w) || (/^\p{L}{4}/u.test(w) && x.startsWith(plain(w).slice(0, 3)))) ||
            (/^\d+$/.test(w) && all[i - 1] === 'No.' && !of.join(' ').includes(`no ${w}`)),
        )
        .join(' ');
      return tidy(rest.length > 2 && !/^(no\.?|nr\.?)$/i.test(rest) ? `${work}, ${rest.replace(/^,\s*/, '')}` : work);
    }
    return t;
  }
  return row.work || row.title;
}
