// converter.ts — what this page knows about whoever turns a song into code.
//
// Two can do it. server.ts asks the Restrudel server, like the earlier page.
// listener.js is a small listener inside the page, for a machine without that
// server. page.js knows neither of them, only what stands here. A module that
// is loaded before page.js says who it is (`use`): with-server.ts or alone.js.
import type { Part } from '../lib/keep.ts';
import type { Score } from './score.ts';

/** A converted song. */
export interface Piece {
  /** A new one for every result, also when the same part was converted before. */
  id: string;
  /** Which part of the song it is, in seconds. */
  part: Part;
  /** The notes that choose the picture. */
  drawn: Score;
  /** The notes as they sound in the recording; the loop is as long as the part. */
  heard: Score;
  code: string;
  /** The notes of the code. Null: only Strudel can say (editor.ts). */
  written: Score | null;
  /** It was there already: an example that somebody has converted before. Nobody has to wait for it. */
  ready?: boolean;
}

export interface ConverterState {
  /** False while there is no connection to the server. */
  connected: boolean;
  /** The song that is worked on; it also comes back here after a reload. */
  file: File | null;
  /** 0 to 1 while the song goes up, else null. */
  sending: number | null;
  working: boolean;
  /** The part that is converted, or was the last one. */
  part: Part | null;
  /** The part to mark when the song opens. Only an example has one. */
  marked: Part | null;
  /** 0 cutting, 1 listening, 2 writing; null while something else is awaited. */
  step: 0 | 1 | 2 | null;
  /** What is awaited, in words. */
  said: string | null;
  /** What went wrong last. A new object for every new problem. */
  problem: { text: string } | null;
  /** The newest result. It stays while the next one is made. */
  piece: Piece | null;
  /** For the browser tests: which stage and which job, like the earlier page. */
  stage: string;
  job: string;
}

export interface Converter {
  /** What happens to a song, for the foot of the page, when it is not what stands there. */
  readonly about?: string;
  /** Seconds a part may have. */
  readonly shortest: number;
  readonly longest: number;
  getState(): ConverterState;
  /** Calls back after every change. */
  subscribe(listener: () => void): void;
  /** Connect, and bring back what a reload has left behind. */
  open(): void;
  /** `known`: what the server calls the song, when it has it already (examples.ts). */
  pick(file: File, known?: string | null): void;
  convert(part: Part, sound: AudioBuffer): void;
  stop(): void;
  /**
   * The song leaves this page and this device. `every`: also one that another tab
   * has put on this device. Resolves when it is gone.
   */
  forget(every?: boolean): Promise<void>;
}

/** Strudel's own editor, where the page may load it. */
export type Pen = typeof import('./editor.ts');

export let converter: Converter;
export let pen: Pen | null = null;

export function use(who: Converter, editor: Pen | null) {
  converter = who;
  pen = editor;
}
