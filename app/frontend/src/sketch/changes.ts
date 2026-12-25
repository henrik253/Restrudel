// changes.ts — what is different in a code, compared with the one before: for the highlighter,
// and for the sentence that says it. Pure: test/changes.test.ts.

export interface Changes {
  /** Places in the new code, never over the end of a line. */
  marks: [from: number, to: number][];
  /** So many lines are new or different. */
  lines: number;
  /** So many are not there any more. */
  gone: number;
  /** Nearly everything is different: then nothing stands out. */
  most: boolean;
}

/** A piece of both texts, from here to there, that is not the same. */
interface Hunk {
  a: [number, number];
  b: [number, number];
}

const MOST = 0.6;
/** Pieces with more words than this are compared by lines only. */
const LARGE = 1_500_000;

/** Where two lists differ: what they have in common, in the same order, is as long as possible. */
function hunks(a: string[], b: string[]): Hunk[] | null {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let [endA, endB] = [a.length, b.length];
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) (endA--, endB--);
  const [n, m] = [endA - start, endB - start];
  if (!n && !m) return [];
  if (!n || !m) return [{ a: [start, endA], b: [start, endB] }];
  if (n * m > LARGE) return null;
  // common[i, j]: how many are common from here to the end
  const common = new Uint16Array((n + 1) * (m + 1));
  const at = (i: number, j: number) => i * (m + 1) + j;
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      common[at(i, j)] =
        a[start + i] === b[start + j]
          ? common[at(i + 1, j + 1)] + 1
          : Math.max(common[at(i + 1, j)], common[at(i, j + 1)]);
  const found: Hunk[] = [];
  let [i, j, open] = [0, 0, null as Hunk | null];
  while (i < n || j < m) {
    if (i < n && j < m && a[start + i] === b[start + j]) {
      open = null;
      i++;
      j++;
      continue;
    }
    if (!open) found.push((open = { a: [start + i, start + i], b: [start + j, start + j] }));
    if (j >= m || (i < n && common[at(i + 1, j)] >= common[at(i, j + 1)])) open.a[1] = start + ++i;
    else open.b[1] = start + ++j;
  }
  return found;
}

/** Names, numbers and signs: "d#5" and ".4" are one word each. */
const wordsOf = (text: string) => text.match(/\s+|[\w.#~$]+|[^\w\s.#~$]/g) ?? [];

/** Where each piece begins in the text that they make together. */
function placesOf(pieces: string[], gap: number): number[] {
  const places = [0];
  for (const piece of pieces) places.push(places[places.length - 1] + piece.length + gap);
  return places;
}

export function changesIn(before: string, after: string): Changes {
  const [old, now] = [before.split('\n'), after.split('\n')];
  const lineAt = placesOf(now, 1);
  const none: Changes = { marks: [], lines: 0, gone: 0, most: false };
  const found = hunks(old, now);
  if (!found) return { ...none, lines: now.length, most: true };
  const result = none;
  for (const { a, b } of found) {
    const [was, is] = [old.slice(...a), now.slice(...b)];
    result.lines += is.length;
    result.gone += Math.max(0, was.length - is.length);
    const [oldWords, words] = [wordsOf(was.join('\n')), wordsOf(is.join('\n'))];
    const within = was.length ? hunks(oldWords, words) : null;
    const wordAt = placesOf(words, 0).map((x) => x + lineAt[b[0]]);
    const places = within?.map((h): [number, number] => [wordAt[h.b[0]], wordAt[h.b[1]]]);
    // line by line, so that no stroke runs over the end of one
    for (let i = b[0]; i < b[1]; i++) {
      const [from, to] = [lineAt[i], lineAt[i] + now[i].length];
      const here = (places ?? [[from, to]])
        .map(([x, y]) => [Math.max(from, x), Math.min(to, y)])
        .filter(([x, y]) => after.slice(x, y).trim()) as [number, number][];
      // Something is gone from this line, or it is different nearly everywhere: then it is the whole line.
      const share = here.reduce((sum, [x, y]) => sum + y - x, 0) / Math.max(1, now[i].trim().length);
      const strokes = !here.length || share > MOST ? [[from, to] as [number, number]] : here;
      for (const [x, y] of strokes) {
        const text = after.slice(x, y);
        if (!text.trim()) continue;
        const begin = x + text.length - text.trimStart().length;
        const end = y - (text.length - text.trimEnd().length);
        const last = result.marks[result.marks.length - 1];
        // two strokes with a bracket or a blank between them are one
        if (last && begin - last[1] < 4 && !after.slice(last[1], begin).includes('\n')) last[1] = end;
        else result.marks.push([begin, end]);
      }
    }
  }
  const marked = result.marks.reduce((sum, [x, y]) => sum + y - x, 0);
  result.most = marked > MOST * after.replace(/\s/g, '').length && result.lines > 2;
  return result;
}

/** The same in one sentence. */
export function inWords({ lines, gone, most }: Changes): string {
  if (most) return 'Nearly all of it is new.';
  const different = lines === 1 ? '1 line is different' : `${lines} lines are different`;
  const away = gone === 1 ? '1 line is gone' : `${gone} lines are gone`;
  return `${lines && gone ? `${different}, ${away}` : lines ? different : gone ? away : 'Nothing is different'}.`;
}
