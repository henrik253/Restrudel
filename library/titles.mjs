// titles.mjs: from what volunteers have typed to a title one can read, and which pieces are versions of one work.
// "Bach - Sonata No. 1 in G minor - BWV 1001 - Presto" becomes "Sonata No. 1 in G minor, BWV 1001, Presto".

/** Small letters without accents, for comparing. */
export const plain = (text) =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

// Letters that are left when a text in another alphabet was stored with the wrong code. Nobody can read them again.
const LOST = /[\u0080-\u009f\u00ad]|Ð|Ñ|Ã|Â|Å(?![a-zå])|â€|\ufffd|[^\s]*[æçéèäåã][¸·°»¼½¾¹²³´µ¶¢£¤¥¦§©«¬®¯][^\s]*/u;
const lost = (text) => LOST.test(text);

const SPELL = [
  [/\bdvo.{0,2}.k\b/giu, 'Dvořák'],
  [/&amp;/g, '&'],
  [/&quot;|[“”„«»]|''/g, '"'],
  [/[‘’´`]/g, "'"],
  [/[–—−]/g, ' - '],
  [/_/g, ' '],
  [/\s+/g, ' '],
];

// Everything that says for whom it is written: it stands in another place on the page.
const FOR = /\b(piano solo|solo piano|piano 4 hands|4 hands|full score|sheet music|easy piano|piano score|satb|ssaa|ttbb)\b/gi;

const NUMBERS = [
  // Opus 9 No2, op.9 nr. 2, Op 9, No 2
  [/\b(?:opus|op)\b\.?\s*(?:posth?\.?\s*)?(\d+[a-z]?)\s*,?\s*(?:-\s*)?(?:number|numero|nr|no|n|nº|n°|#)\.?\s*(\d+[a-z]?)\b/gi, 'Op. $1 No. $2'],
  [/\b(?:opus|op)\b\.?\s*(\d+[a-z]?)\s*\/\s*(\d+)\b/gi, 'Op. $1 No. $2'],
  [/\b(?:opus|op)\b\.?\s*(\d+[a-z]?)\b/gi, 'Op. $1'],
  [/\b(?:no|nr|num|number|n)\b[.ºo°]*\s*(\d+)\b/gi, 'No. $1'],
  [/\bbwv\b\.?:?\s*(?:anh\.?\s*)?(\d+[a-z]?)\b/gi, 'BWV $1'],
  [/\bk(?:v|v\.|\.)?\s*(\d{1,3}[a-z]?)\b(?!\w)/gi, 'K. $1'],
  [/\b(rv|hwv|woo|twv|hob)\b\.?\s*([\dIVX]+[a-z]?(?:[:/]\d+[a-z]?)*)/gi, (_, a, b) => `${{ rv: 'RV', hwv: 'HWV', woo: 'WoO', twv: 'TWV', hob: 'Hob.' }[a.toLowerCase()]} ${b}`],
  [/\bD\.?\s*(\d{1,3})\b(?!\w)/g, 'D. $1'],
];

const SMALL = new Set('a an and as at but by for from in into is it la le les de des du der die das den dem des di del della e el et in la lo los the of on or to und von vom zu zur im with'.split(' '));
const headline = (text) =>
  text
    .toLowerCase()
    .split(' ')
    .map((w, i) => (i && SMALL.has(w) ? w : w.replace(/^([("'[]*)(\p{L})/u, (_, a, b) => a + b.toUpperCase())))
    .join(' ')
    .replace(/\b(bwv|rv|hwv|ii|iii|iv|vi|vii|viii|ix|xi|xii)\b/gi, (x) => x.toUpperCase());

/** The names under which a composer may stand in a title. */
function namesOf(composer) {
  const words = composer.replace(/\b(II|Jr\.|I)$/, '').trim().split(' '),
    last = words.at(-1),
    first = words.slice(0, -1).filter((w) => /^\p{Lu}/u.test(w)),
    dots = first.map((w) => w[0] + '\\.?').join('\\s*'),
    any = first.map((w) => `${w}\\.?|${w[0]}\\.?`).join('|');
  const spelt = {
    Tchaikovsky: 'Tcha[iï]kovsk[iy]|Tschaikowsky|Tschaikowski|Tsjaikovski|Czajkowski|Chaikovsky|Tchaikowsky',
    Handel: 'H[aä]e?ndel',
    'Rimsky-Korsakov': 'Rimsky[- ]Korsako(?:v|ff|w)',
    Mussorgsky: 'Mus{1,2}org(?:sky|ski)',
    Dvořák: 'Dvo[rř][aá]k',
    'Saint-Saëns': 'Saint[- ]Sa[eë]ns',
    Fauré: 'Faur[eé]',
    Chopin: 'Chopin',
    'des Prez': 'des ?Prez',
    Strauss: 'Strau(?:ss|ß)',
  };
  const name = spelt[last] ?? last.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return `(?:(?:(?:${any})[\\s-]*)*|${dots}\\s*)(?:von |van |di |de |da )?(?:${name})`;
}

export function clean(title, composer) {
  let t = title;
  for (const [from, to] of SPELL) t = t.replace(from, to);
  // a part in another alphabet
  t = t.replace(/\(([^()]*)\)/g, (all, inside) => (lost(inside) ? ' ' : all));
  t = t.split(/\s[-/|]\s/).filter((x) => !lost(x)).join(' - ');
  if (lost(t)) return '';
  const name = namesOf(composer),
    years = '(?:\\s*[([]?\\s*\\d{4}\\s*-+\\s*\\d{4}\\s*[)\\]]?)?';
  for (const [from, to] of NUMBERS) t = t.replace(from, to);
  t = t
    .replace(FOR, ' ')
    .replace(new RegExp(`\\b(?:composed |written |music )?(?:by|von|de|di|by:)\\s+${name}\\b${years}`, 'giu'), ' ')
    .replace(new RegExp(`(^|[-,:;(/|.]\\s*)${name}(?:'s)?${years}\\s*(?=$|[-,:;)/|.])`, 'giu'), '$1')
    .replace(new RegExp(`^${name}(?:'s)?${years}[\\s:,-]+(?=\\S)`, 'iu'), '')
    .replace(new RegExp(`[\\s,(-]+${name}${years}[)\\s]*$`, 'iu'), '');
  // what is left of brackets and dashes
  for (let i = 0; i < 3; i++)
    t = t
      .replace(/\(\s*[-,;:.]*\s*\)|\[\s*\]|"\s*"/g, ' ')
      .replace(/\(\s+/g, '(')
      .replace(/\s+([),.;:])/g, '$1')
      .replace(/^[\s\-,:;./|)&]+|[\s\-,:;/|(&]+$/g, '')
      .replace(/\s+/g, ' ')
      .replace(/(?:\s*[-,]\s*){2,}/g, ' - ')
      .replace(/^\(([^()]*)\)$/, '$1');
  const letters = t.replace(/[^\p{L}]/gu, '');
  if (letters.length > 4 && letters === letters.toUpperCase()) t = headline(t);
  else if (letters && letters === letters.toLowerCase()) t = headline(t);
  t = t.replace(/ - (?=(?:Op|BWV|K|RV|HWV|WoO|TWV|D|Hob)\.? \d)/g, ', ').replace(/\s(?=(?:BWV|RV|HWV|K\.|D\.|WoO|TWV) \d)/g, ' ');
  return t[0] ? t[0].toUpperCase() + t.slice(1) : '';
}

/** A title for the page. A reader's own word comes first (pieces.tsv). */
export function titleOf(row, credits = []) {
  for (const raw of [row.title, ...credits, row.work]) {
    const t = clean(raw ?? '', row.composer);
    if (t.length >= 3 && !/^(untitled|score|title|test|piece|composition|music|song|no title|\d+)$/i.test(t)) return t;
  }
  return row.work || row.title;
}
