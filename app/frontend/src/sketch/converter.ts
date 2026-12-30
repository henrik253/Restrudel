// converter.ts — what this page knows about whoever turns a song into code.
//
// Two can do it. server.ts asks the Restrudel server, like the earlier page.
// listener.js is a small listener inside the page, for a machine without that
// server. page.js knows neither of them, only what stands here. A module that
// is loaded before page.js says who it is (`use`): with-server.ts or alone.js.
import type { Part } from '../lib/keep.ts';
import type { CodegenMode, ModelChoice } from '../protocol.ts';
import type { Details } from './details.ts';
import type { Score } from './score.ts';

/** A converted song: its notes. The code is the visitor's and stands in ConverterState. */
export interface Piece {
  /** A new one for every conversion, and for every other beat on which its code is written again. */
  id: string;
  /** Which conversion that was. */
  job: string;
  /** Which part of the song it is, in seconds. */
  part: Part;
  /** The second of the part in which the code begins. Not there: with the part. */
  start?: number;
  /** The notes that choose the picture, on the grid and at the tempo of the code as it came. */
  drawn: Score;
  /** The notes as they sound in the recording; the loop is as long as the part. */
  heard: Score;
  /** The notes of the code as it came. Null: only Strudel can say (editor.ts). */
  written: Score | null;
  /** It was there already: an example that somebody has converted before. Nobody has to wait for it. */
  ready?: boolean;
}

/** What one may choose before a part becomes code. Whatever is not there is chosen by the converter. */
export interface Choices {
  /** What the first version should be like, in words. */
  wish?: string;
  /** How the notes become code. */
  way?: CodegenMode;
  /** Which model listens. */
  model?: ModelChoice;
  /** How loud the part is made before the model hears it, in dBFS. */
  level?: number;
}

export interface ConverterState {
  /** False while there is no connection to the server. */
  connected: boolean;
  /** The song that is worked on; it also comes back here after a reload. */
  file: File | null;
  /** 0 to 1 while the song goes up, else null. */
  sending: number | null;
  /** A part becomes code, and there is nothing to show yet. */
  working: boolean;
  /** The code on the sheet is being changed, or written once more. It stays there until the new one comes. */
  changing: boolean;
  /** The part that is converted, or was the last one. */
  part: Part | null;
  /** The part to mark when the song opens. Only an example has one. */
  marked: Part | null;
  /** 0 cutting, 1 listening, 2 writing; null while something else is awaited. */
  step: 0 | 1 | 2 | null;
  /** What is awaited, in words. */
  said: string | null;
  /** What went wrong last. A new object for every new problem. `library`: that is where to go on now. */
  problem: { text: string; library?: boolean } | null;
  /**
   * The notes of the part that becomes code, while that is still being written: enough for the drawing. When the code
   * comes this very piece is `piece`. When it fails they stay, and `finish` tries it once more from them.
   */
  notes?: Piece | null;
  /** The newest result. It stays while the next one is made. */
  piece: Piece | null;
  /** The text on the sheet, with everything the visitor has typed. */
  code: string | null;
  /** What one step back would take away, and one step forth bring back, by name. Null: there is no such step. */
  undo: string | null;
  redo: string | null;
  /** Can this converter change code as somebody says it in words? */
  words: boolean;
  /** The words it is working on, or could not follow. */
  wish: string | null;
  /** How the code came about. Null: there is nothing to tell. */
  details: Details | null;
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
  /** Letters a wish may have, as far as that is known. */
  readonly longestWish?: number;
  getState(): ConverterState;
  /** Calls back after every change. */
  subscribe(listener: () => void): void;
  /** Connect, and bring back what a reload has left behind. */
  open(): void;
  /**
   * What keeps a new song from becoming code just now. To be asked before anybody goes to any trouble for one: before
   * the microphone opens, and before a part is marked. Null: nothing that is known. Not there: there is never anything.
   */
  refuses?(): Promise<ConverterState['problem']>;
  /** `known`: what the server calls the song, when it has it already (examples.ts). */
  pick(file: File, known?: string | null): void;
  convert(part: Part, sound: AudioBuffer, choices?: Choices): void;
  /** Ends whatever is being made. The code on the sheet stays. */
  stop(): void;
  /** The visitor has typed: this is the text on the sheet now. */
  type(code: string): void;
  undo(): void;
  redo(): void;
  /** Lays another code on the sheet. Undo leads back, and calls the step by this name. */
  put(name: string, code: string): void;
  /**
   * Changes the code on the sheet as these words say, and nothing else in it. `marked`: only this
   * piece of it. Not there when `words` is never true.
   */
  change?(wish: string, marked?: { from: number; to: number }): void;
  /** Writes the code once more from the notes: on another beat, or in another way. */
  rewrite?(how: { bpm?: number; way?: CodegenMode }): void;
  /** The code of `notes` has failed: once more, without listening again. */
  finish?(): void;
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
