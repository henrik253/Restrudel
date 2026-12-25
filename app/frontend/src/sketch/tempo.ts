// tempo.ts — the line of a code that says how fast it is, and the same code a little faster.
// Strudel counts cycles; the converter writes one bar of four beats into each: setcpm(96/4).
// Pure: test/tempo.test.ts.
import type { Score } from './score.ts';

export const SLOWEST = 20;
export const FASTEST = 300;

/** The call that sets the tempo. */
interface Call {
  from: number;
  to: number;
  /** Beats in a minute; null when somebody has written something here that one has to calculate. */
  bpm: number | null;
  /** Beats in a cycle. */
  beats: number;
  at(bpm: number): string;
}

// Remarks and texts in quotes are read over: a tempo in them is none.
const PIECES = /\/\/.*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b(set[cC]p([ms]))\s*\(/g;
const NUMBER = String.raw`\s*(\d+\.?\d*|\.\d+)\s*`;
const BY_BEATS = new RegExp(`^${NUMBER}/${NUMBER}$`); // setcpm(96/4)
const IN_SECONDS = new RegExp(`^${NUMBER}/\\s*60\\s*/${NUMBER}$`); // setcps(96/60/4)
const ALONE = new RegExp(`^${NUMBER}$`); // setcpm(24), setcps(.4)
const BEATS = 4;

/** Where the bracket that opens before `at` is closed. */
function closing(code: string, at: number): number {
  for (let depth = 1; at < code.length; at++) {
    if (code[at] === '(') depth++;
    if (code[at] === ')' && !--depth) return at;
  }
  return -1;
}

/** The last one counts, as in Strudel. */
function callIn(code: string): Call | null {
  let last: Call | null = null;
  for (const m of code.matchAll(PIECES)) {
    if (!m[1]) continue;
    const [name, unit] = [m[1], m[2]];
    const open = m.index + m[0].length;
    const close = closing(code, open);
    if (close < 0) continue; // somebody is typing it just now
    const text = code.slice(open, close);
    const beats = (unit === 'm' ? BY_BEATS : IN_SECONDS).exec(text);
    const alone = beats ? null : ALONE.exec(text);
    last = {
      from: m.index,
      to: close + 1,
      bpm: beats ? Number(beats[1]) : alone ? Number(alone[1]) * BEATS * (unit === 'm' ? 1 : 60) : null,
      beats: beats ? Number(beats[2]) : BEATS,
      at: (bpm) => (beats ? `${name}(${bpm}${unit === 'm' ? '' : '/60'}/${beats[2]})` : `setcpm(${bpm}/${BEATS})`),
    };
  }
  return last;
}

/** Beats in a minute, as the code says it; null when it does not say it, or not in plain numbers. */
export const tempoOf = (code: string): number | null => callIn(code)?.bpm ?? null;

/** The same in cycles a second, as Strudel's clock counts. */
export function cyclesOf(code: string): number | null {
  const call = callIn(code);
  return call?.bpm && call.beats ? call.bpm / call.beats / 60 : null;
}

/** The same code at this tempo. If it has no line for that, it gets one in front. */
export function atTempo(code: string, bpm: number): string {
  const call = callIn(code);
  return call ? code.slice(0, call.from) + call.at(bpm) + code.slice(call.to) : `setcpm(${bpm}/${BEATS})\n${code}`;
}

/** The next whole number, up or down. */
export const stepFrom = (bpm: number, by: number): number =>
  Math.min(FASTEST, Math.max(SLOWEST, by > 0 ? Math.floor(bpm) + by : Math.ceil(bpm) + by));

/** The same song after its code has got another tempo: everything behind that line has moved. */
export function retimed(score: Score, code: string): Score {
  const behind = callIn(score.code)?.to ?? 0;
  const by = code.length - score.code.length;
  return {
    ...score,
    code,
    bpm: tempoOf(code) ?? score.bpm,
    spots: score.spots.map((place) => (place >= behind ? place + by : place)),
  };
}
