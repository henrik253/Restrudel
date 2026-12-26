// words.ts — what the page says about a piece of the library. The titles there are complete, "Piano Sonata No. 8
// ("Pathétique"), Op. 13: Grave". Under a small figure there is room for the name that people use: Pathétique Sonata.

/** Under how many letters a name stays on two short lines. */
const SHORT = 28;

// Op. 27 No. 2, BWV Anh. 114, K. 331, Hob. XVI:37, WoO 59
const NUMBER =
  /,?\s*(?<![\p{L}\d])(?:Op|BWV|BuxWV|KV?|RV|HWV|D|S|WoO|B|Hob|TWV|L|Wq|Z|TrV|WAB|M|G)\.?\s*(?:Anh\.?\s*|posth\.?\s*)?(?:[IVX]+[:.]\s*)?\d+[a-z]?(?:[:/]\d+)?(?:,?\s*No\.\s*\d+[a-z]?)?(?![\p{L}\d])/gu;
// How fast something is played is no name
const PACE =
  /^(?:(?:molto|poco|un poco|assai|tempo|con|alla|più|quasi|sempre|non|ma|in)\s+)*(?:allegr|andant|adagi|larg|prest|grave|gravement|moderat|vivac|vivo|lent|maestos|sostenut|affettuos|animat|brisk|slow|fast|\d)/i;
const KEY = /,?\s+in\s+[A-H](?:[-\s]?(?:flat|sharp)|♭|♯)?(?:[\s-]+(?:major|minor))?(?![\p{L}])/iu;

/** The name under a small figure, as short as people say it. */
export function shortName(title: string): string {
  // Étude in A minor, Op. 25 No. 11 ("Winter Wind") → Winter Wind Étude
  const nick = title.match(/^([^("“]+?)\s*\(["“]([^"”]+)["”]\)/u);
  if (nick) {
    const kind =
      nick[1]
        .split(/\s+(?:No\.|in|for)\s|,/u)[0]
        .trim()
        .split(/\s+/)
        .pop() ?? '';
    return nick[2].split(/\s+/).length > 2 || nick[2].includes(kind) ? nick[2] : `${nick[2]} ${kind}`;
  }
  const [head, ...parts] = title
      .replace(/\s*\([^)]*\)/gu, '')
      .replace(NUMBER, '')
      .split(/:\s+/u),
    numbered = /\sNo\.\s*\d/u.test(head),
    name = tidy(numbered ? head.replace(KEY, '') : head),
    part = tidy(parts[0] ?? '');
  if (!name) return title;
  const both = `${name}: ${part}`;
  return !part || PACE.test(part) || both.length > SHORT ? name : both;
}

/**
 * The same name again and again, each time shorter: what people leave out first when there is no room for all of it. The
 * page takes the first one that fits on its two lines.
 */
export function shorter(name: string): string[] {
  const names = [name];
  for (const [part, kept] of [
    [KEY, ''], // Violin Concerto in E minor → Violin Concerto
    [/[:,]\s[^:,]+$/u, ''], // Wachet auf, ruft uns die Stimme → Wachet auf
    [/\sNo\.\s*\d+$/u, ''], // Brandenburg Concerto No. 2 → Brandenburg Concerto
    [/^(?:The|In the)\s+/u, ''], // The Girl with the Flaxen Hair → Girl with the Flaxen Hair
    [/^.+?\sof the\s(?=\p{Lu}\S*\s)/u, ''], // Dance of the Sugar Plum Fairy → Sugar Plum Fairy
  ] as const) {
    const last = names[names.length - 1],
      next = tidy(last.replace(part, kept));
    if (next !== last && next.length > 4) names.push(next); // Va, pensiero stays as it is
  }
  return names.slice(1);
}

const tidy = (text: string) =>
  text
    .replace(/\s+/gu, ' ')
    .replace(/\s*,\s*(?=,|$)/gu, '')
    .replace(/^[\s,:]+|[\s,:-]+$/gu, '');

// Those who are not called by their last word
const CALLED: Record<string, string> = {
  'Claude Joseph Rouget de Lisle': 'Rouget de Lisle',
  'Élisabeth Jacquet de La Guerre': 'Jacquet de La Guerre',
  'Hildegard von Bingen': 'Hildegard von Bingen',
  'Alfonso X of Castile': 'Alfonso X',
  'Josquin des Prez': 'Josquin',
  'Adam Václav Michna z Otradovic': 'Michna',
  'Giovanni da Cascia': 'Giovanni da Cascia',
  'Jacob van Eyck': 'van Eyck',
  'Pierre de la Rue': 'de la Rue',
  'Jean Baptiste Loeillet of Ghent': 'Loeillet',
  'Jean-Baptiste Loeillet of Ghent': 'Loeillet',
};
// ... and the families in which everybody means one of them
const MEANT: Record<string, string> = { Bach: 'Johann Sebastian', Mozart: 'Wolfgang Amadeus', Haydn: 'Joseph' };

/** Ludwig van Beethoven → Beethoven, Carl Philipp Emanuel Bach → C. P. E. Bach, Johann Strauss II → Strauss II */
export function lastName(by: string): string {
  if (CALLED[by]) return CALLED[by];
  const all = by.split(/\s+/),
    last = all[all.length - 1];
  if (/^(?:[IVX]+|[JS]r\.?)$/u.test(last)) return all.slice(-2).join(' ');
  const first = all.slice(0, -1);
  if (!MEANT[last] || first.join(' ') === MEANT[last]) return last;
  return [...first.map((name) => `${name[0]}.`), last].join(' ');
}

/**
 * A number stays in the same line as its sign, "Op. 27 No. 2" never ends with a line for the 2, and so do the two words of
 * a key, "D minor". As long as before.
 */
export const together = (text: string): string =>
  text
    .replace(
      /(?<![\p{L}\d])((?:No|Nos|Op|Anh|Hob|Act|Part|Book|KV?|[BDSRHW]W?V?|BWV|WoO)\.?) (?=[\dIVX])/gu,
      '$1\u00a0',
    )
    .replace(/(?<![\p{L}\d])([A-H](?:-flat|-sharp|♭|♯)?) (?=(?:major|minor)(?!\p{L}))/gu, '$1\u00a0');

export const years = ({ born, died }: { born: number; died: number }) => `${born}–${died}`;

/** Below the rows: how many works fit, and how many of them are to be seen. */
export function howMany(seen: number, works: number): string {
  if (works > seen) return `${seen} of ${works.toLocaleString('en')} pieces`;
  return works === 1 ? '1 piece' : `${works} pieces`;
}
