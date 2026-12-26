// plays.ts — does Strudel play exactly the notes of a score, at its tempo? For library.test.ts, and for
// library/check.mjs, which asks it for every piece.
import { pitchOf, type Score } from '../src/sketch/score.ts';
import { strudel } from './strudel.ts';

type Sound = [at: number, tone: string];
const DRUMS: Record<string, string> = { '-1': 'bd', '-2': 'sd', '-3': 'hh', '-4': 'oh', '-5': 'cp', '-6': 'rim', '-7': 'lt', '-8': 'cr' };
const sorted = (list: Sound[]) => list.sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : a[0] - b[0]));

/** What is wrong, in words; nothing when all is right. A 32nd is 12.5 hundredths of a beat: 12 and 13 are both right. */
export async function wrongIn(s: Score): Promise<string> {
  const { pattern, cps } = await strudel(s.code);
  if (Math.abs(cps * 60 * s.beat - s.bpm) > 0.01) return `the tempo is ${(cps * 60 * s.beat).toFixed(1)}, and not ${s.bpm}`;
  const heard: Sound[] = pattern.queryArc(0, s.bars).filter((h: { hasOnset(): boolean }) => h.hasOnset())
    .map((h: { whole: { begin: unknown }; value: { note?: string; s: string } }): Sound =>
      [Number(h.whole.begin) * s.beat * 100, h.value.note === undefined ? h.value.s : String(pitchOf(h.value.note))]);
  const written = sorted(s.notes.map(([at, , p]): Sound => [at, p < 0 ? DRUMS[p] : String(p)]));
  sorted(heard);
  if (heard.length !== written.length) return `${heard.length} notes, and not ${written.length}`;
  const i = written.findIndex(([at, tone], k) => heard[k][1] !== tone || Math.abs(heard[k][0] - at) > 1);
  return i < 0 ? '' : `${heard[i].join(' ')}, and not ${written[i].join(' ')}`;
}
