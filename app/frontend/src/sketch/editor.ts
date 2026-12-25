// editor.ts — Strudel's own editor on this page: the same <strudel-editor>
// (@strudel/repl) as on the earlier page. There is exactly one. It stands on the
// sheet of a converted song, and in the big window when somebody opens that.
//
// It is a big download (a text editor and a whole sound engine), so it is only
// fetched when a song is being converted or the big window is opened. Until it
// is there, and also when it never comes, the page shows the code as plain text.
import { LONGEST, type Hap, type Pattern } from './score.ts';

/** The parts of Strudel's editor object this page uses. */
interface Mirror {
  root: HTMLElement;
  code: string;
  prebaked: Promise<unknown>;
  editor: {
    state: { doc: { length: number }; selection: { main: Place } };
    viewport: Place;
    scrollDOM: HTMLElement;
    contentDOM: HTMLElement;
    requestMeasure(): void;
    coordsAtPos(pos: number): { top: number; bottom: number } | null;
    lineBlockAt(pos: number): { top: number };
    domAtPos(pos: number): { node: Node; offset: number };
    dispatch(what: {
      changes?: Place & { insert: string };
      selection?: { anchor: number };
      effects?: unknown;
      filter?: boolean;
    }): void;
    focus(): void;
  };
  repl: {
    evaluate(code: string, autostart: boolean): Promise<unknown>;
    scheduler: { started: boolean; cps: number; lastEnd: number; now(): number; setCps(cps: number): void };
    state: { pattern?: Pattern; error?: unknown; code: string; activeCode: string };
  };
  setCode(code: string): void;
  highlight(haps: Hap[], cycle: number): void;
  reconfigureExtension(name: string, value: unknown): void;
  stop(): Promise<void>;
}

/** A piece of the text. */
export interface Place {
  from: number;
  to: number;
}

/** What Strudel puts on the global object once its modules are there. */
interface Scope {
  registerSoundfonts?: unknown;
  setAudioContext(context: AudioContext): void;
  initAudio(): Promise<void>;
  getSound(name: string):
    | undefined
    | {
        data?: { type?: string };
        onTrigger(at: number, value: object, onended: () => void): Promise<{ stop?: (at: number) => void } | undefined>;
      };
}
const scope = globalThis as unknown as Scope;

export interface Reading {
  code: string;
  pattern: Pattern;
  /** Cycles in a second. */
  cps: number;
  /** A sound the code asks for that does not exist. The rest of the code plays. */
  lacks?: string;
}

const later = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

let mirror: Mirror | null = null;
let loading: Promise<boolean> | null = null;
let context: AudioContext | null = null;
/** Resolves when the lists of all sounds are there. They come from the web. */
let sounds: Promise<unknown> = Promise.resolve();
let listed = false;
/** Everything the code plays, once read; for lighting it up while the recording plays. */
let events: { hap: Hap; from: number; to: number }[] = [];
let lit = '';
/** Does the editor know which places of the text are notes? It forgets them when its music stops. */
let marked = false;
let wasPlaying = false;
let onChange: () => void = () => {};
let onSelect: () => void = () => {};
/** The code is being changed: until that is done one can read it, but not type into it. */
let held = false;
/** What the editor was filled with last. What its own Undo knows from before that is another song. */
let origin = '';

export const ready = () => mirror !== null;
export const playing = () => mirror?.repl.scheduler.started ?? false;
export const codeNow = () => mirror?.code ?? '';
/** Called whenever the music starts or stops, or the text changes. */
export const listen = (listener: () => void) => {
  onChange = listener;
};
/** Called whenever another piece of the text is marked, or none any more. */
export const listenToMarks = (listener: () => void) => {
  onSelect = listener;
};

/**
 * Fetches the editor; resolves with false when it does not come, and the next
 * call tries again. Strudel plays through the audio context of this page: that
 * one is unlocked by the first tap, and it wakes up after a locked screen.
 */
export function load(audio: AudioContext): Promise<boolean> {
  loading ??= make(audio)
    .then(() => true)
    .catch((e) => {
      console.warn('Strudel\u2019s editor could not be loaded:', e);
      loading = null;
      return false;
    });
  return loading;
}

async function make(audio: AudioContext) {
  // At the first press of a mouse Strudel would make an audio context of its own.
  const quiet = (e: Event) => e.stopPropagation();
  window.addEventListener('mousedown', quiet, true);
  try {
    await import('@strudel/repl');
    const holder = document.createElement('div');
    holder.hidden = true;
    const element = document.createElement('strudel-editor') as HTMLElement & { editor: Mirror };
    element.setAttribute('code', '//');
    holder.append(element);
    document.body.append(holder); // now the element makes its editor, next to itself
    const made = element.editor;
    sounds = made.prebaked.then(
      () => {
        listed = true;
      },
      (e) => console.warn('not all sounds are there:', e),
    );
    // Reading code needs only the functions, not the lists of all sounds.
    made.prebaked = functions();
    await made.prebaked;
    scope.setAudioContext(audio);
    void scope.initAudio();
    context = audio;
    dress(made);
    extend(made);
    element.addEventListener('update', () => {
      if (wasPlaying && !playing()) marked = false;
      wasPlaying = playing();
      onChange();
    });
    mirror = made;
    hold(held);
  } finally {
    window.removeEventListener('mousedown', quiet, true);
  }
}

/** Waits until the functions of Strudel's language are there. */
async function functions() {
  for (const end = Date.now() + 30_000; !scope.registerSoundfonts; await later(40)) {
    if (Date.now() > end) throw new Error('the language did not load');
  }
}

/** The editor in the look of this page; the rest is in the page's own styles. */
function dress(made: Mirror) {
  made.root.removeAttribute('style');
  made.root.className = 'pen';
  made.editor.scrollDOM.style.fontFamily = '';
  made.reconfigureExtension('theme', 'whitescreen');
  made.reconfigureExtension('isLineNumbersDisplayed', false);
  made.reconfigureExtension('isLineWrappingEnabled', true);
  made.reconfigureExtension('isFlashEnabled', false);
}

interface Extension {
  of(what: unknown): unknown;
}

/**
 * Two things that Strudel has no setting for. The classes for that belong to the
 * editor inside Strudel's file, and are only to be had from the editor itself:
 * it does not take those of a second copy.
 */
function extend(made: Mirror) {
  const { editor, root } = made;
  const View = editor.constructor as unknown as { updateListener: Extension; scrollIntoView(pos: number): object };
  const State = editor.state.constructor as unknown as { changeFilter: Extension };
  const Effect = View.scrollIntoView(0).constructor as unknown as { appendConfig: Extension };
  editor.dispatch({
    effects: Effect.appendConfig.of([
      State.changeFilter.of(() => !held),
      View.updateListener.of((update: { selectionSet: boolean; docChanged: boolean }) => {
        if (update.selectionSet || update.docChanged) onSelect();
      }),
    ]),
  });
  // The editor's own Undo and Redo do not ask that filter.
  for (const kind of ['keydown', 'beforeinput']) {
    root.addEventListener(
      kind,
      (e) => {
        const way = wayOf(e as KeyboardEvent & InputEvent);
        if (!way || !(held || (way === 'back' && made.code === origin))) return;
        e.preventDefault();
        e.stopPropagation();
      },
      true,
    );
  }
}

/** Is this the editor's own Undo or Redo? By a key, or out of a menu. */
function wayOf({ key, ctrlKey, metaKey, altKey, shiftKey, inputType }: KeyboardEvent & InputEvent) {
  if (inputType) return inputType === 'historyUndo' ? 'back' : inputType === 'historyRedo' ? 'forth' : null;
  const letter = key?.toLowerCase();
  if (altKey) return letter === 'u' ? 'forth' : null;
  if (!ctrlKey && !metaKey) return null;
  if (letter === 'y') return 'forth';
  return letter !== 'z' && letter !== 'u' ? null : shiftKey ? 'forth' : 'back';
}

/** From now on one can only read the text, or type again. */
export function hold(on: boolean) {
  held = on;
  mirror?.root.classList.toggle('held', on);
  mirror?.editor.contentDOM.setAttribute('aria-readonly', String(on));
}

/** Puts the editor into this box: the sheet, or the big window. */
export function standIn(box: Element) {
  if (!mirror || mirror.root.parentElement === box) return; // moving it would take the cursor away
  box.append(mirror.root);
  mirror.editor.requestMeasure();
}

/** The code of another song. */
export function write(code: string) {
  if (!mirror || mirror.code === code) return;
  origin = code;
  stop();
  swap(code);
  mirror.editor.scrollDOM.scrollTop = 0;
}

/**
 * Another text, while the music goes on. What is the same at the beginning and
 * at the end is not touched, so the cursor and the place one reads stay where
 * they are. For the editor it is one step: its own Ctrl+Z goes back over it.
 */
export function swap(code: string) {
  if (!mirror || mirror.code === code) return;
  const { editor, code: old } = mirror;
  let from = 0;
  while (from < old.length && old[from] === code[from]) from++;
  let [to, end] = [old.length, code.length];
  while (to > from && end > from && old[to - 1] === code[end - 1]) {
    to--;
    end--;
  }
  const { scrollTop } = editor.scrollDOM;
  editor.dispatch({ changes: { from, to, insert: code.slice(from, end) }, filter: false });
  editor.scrollDOM.scrollTop = scrollTop;
}

/** The piece of the text that the visitor has marked. */
export function chosen(): Place | null {
  if (!mirror) return null;
  const { from, to } = mirror.editor.state.selection.main;
  return mirror.code.slice(from, to).trim() ? { from, to } : null;
}

/** No piece is marked any more; the cursor stays at its end. */
export function unmark() {
  const place = chosen();
  if (place) mirror!.editor.dispatch({ selection: { anchor: place.to } });
}

/** The same piece on the page, for whoever draws something there. Null: it is far below or above what one sees. */
export function rangeOf({ from, to }: Place): Range | null {
  if (!mirror) return null;
  const { editor } = mirror;
  const [start, end] = [Math.max(from, editor.viewport.from), Math.min(to, editor.viewport.to)];
  if (end <= start) return null;
  const [a, b] = [editor.domAtPos(start), editor.domAtPos(end)];
  const range = document.createRange();
  range.setStart(a.node, a.offset);
  range.setEnd(b.node, b.offset);
  return range;
}

export const scrolls = () => mirror?.editor.scrollDOM ?? null;

/** What is wrong with the code, in Strudel's words; null when it can be played. */
function fault(): string | null {
  const { error } = mirror!.repl.state;
  if (!error) return null;
  return String((error as { message?: unknown }).message ?? error);
}

/** Reads the code without a sound. While music plays, the new code takes over at once. */
export async function read(): Promise<Reading | { fault: string }> {
  const { repl, code } = mirror!;
  if (!code.trim()) return { fault: 'There is no code.' };
  await repl.evaluate(code, false);
  const wrong = fault();
  const { pattern } = repl.state;
  if (wrong || !pattern) return { fault: wrong ?? 'This code plays nothing.' };
  events = pattern
    .queryArc(0, LONGEST)
    .filter((hap) => hap.whole)
    .map((hap) => ({ hap, from: Number(hap.whole!.begin), to: Number(hap.whole!.end) }));
  lit = '';
  marked = true;
  if (!playing()) mirror!.highlight([], 0); // else the last note stays lit
  // Strudel says this only on the console, note by note. As long as the lists are not there, nobody knows.
  const lacks = listed ? events.map(soundOf).find((name) => name && !scope.getSound(name)) : undefined;
  return { code, pattern, cps: repl.scheduler.cps, lacks };
}

/** What a visitor is told when something is wrong with the code; null when nothing is. */
export function trouble(got: Reading | { fault: string }): string | null {
  if ('fault' in got) return `Strudel says: ${got.fault.slice(0, 144)}`;
  return got.lacks ? `Strudel has no sound called \u201c${got.lacks}\u201d.` : null;
}

/** The name under which Strudel looks for the sound of a note. */
function soundOf({ hap }: { hap: Hap }): string | undefined {
  const value = hap.value as { s?: unknown; bank?: unknown } | null;
  if (typeof value?.s !== 'string') return undefined;
  return value.bank ? `${value.bank}_${value.s}` : value.s;
}

/**
 * Fetches the sounds the code needs. Strudel does that only when a note is due,
 * and then the first notes are missing.
 */
export async function fetchSounds(limitMs = 6000) {
  const limit = later(limitMs);
  await Promise.race([sounds, limit]);
  const asked = new Map<string, Promise<unknown>>();
  for (const event of events) {
    const s = soundOf(event);
    if (!s) continue;
    const value = event.hap.value as { n?: unknown; note?: unknown };
    const key = `${s} ${value.n} ${value.note}`;
    const sound = scope.getSound(s);
    if (asked.has(key) || asked.size > 99 || !sound || !['sample', 'soundfont'].includes(sound.data?.type ?? ''))
      continue;
    // A note that is connected to nothing: it loads what it needs and stays silent.
    asked.set(
      key,
      sound
        .onTrigger(context!.currentTime, { ...value, s, duration: 0.01 }, () => {})
        .then((note) => note?.stop?.(context!.currentTime)),
    );
  }
  await Promise.race([Promise.allSettled(asked.values()), limit]);
}

/** Plays the code as it stands there, from this cycle on. Resolves with what the visitor is told when it cannot. */
export async function play(from = 0): Promise<string | null> {
  if (!mirror) return 'The editor is not there yet.';
  // Strudel always begins where its clock stopped last, and that is 0 after every stop.
  if (!playing()) mirror.repl.scheduler.lastEnd = from;
  await mirror.repl.evaluate(mirror.code || '//', true);
  const wrong = fault();
  return wrong && trouble({ fault: wrong });
}

export function stop() {
  if (mirror && playing()) void mirror.stop();
}

/** Another tempo, at once and without a jump. The text has to say the same, or the next reading takes it back. */
export const pace = (cps: number) => mirror?.repl.scheduler.setCps(cps);

/** The place of the music one hears now, in cycles; null while the code does not play. */
export function position(): number | null {
  if (!mirror || !playing()) return null;
  const { scheduler } = mirror.repl;
  // Strudel's clock runs 50 ms ahead of its notes, and the loudspeaker is late.
  const late = 0.05 + Math.min(0.25, context!.outputLatency || context!.baseLatency || 0);
  return Math.max(0, scheduler.now() - late * scheduler.cps);
}

/** Lights up what the code says at this cycle, while something else plays it. Null: nothing. */
export function light(cycle: number | null) {
  if (!mirror || playing()) return;
  if (cycle !== null && !marked) {
    marked = true;
    void read();
  }
  const now = cycle === null ? [] : events.filter((e) => e.from <= cycle && cycle < e.to);
  const key = now.map((e) => events.indexOf(e)).join();
  if (key === lit) return;
  lit = key;
  mirror.highlight(
    now.map((e) => e.hap),
    cycle ?? 0,
  );
}

// ---------------------------------------------------------------- the text moves with the music

let byHand = -Infinity;
for (const kind of ['wheel', 'touchmove', 'pointerdown', 'keydown'] as const) {
  addEventListener(
    kind,
    (e) => {
      if (mirror?.root.contains(e.target as Node)) byHand = performance.now();
    },
    { passive: true, capture: true },
  );
}

/**
 * Scrolls the text so that this place can be seen, unless a hand has just moved
 * it. `now`: also then, at once, and the music leaves the text there for a moment.
 */
export function reveal(at: number, calm: boolean, now = false) {
  if (!mirror || (!now && performance.now() - byHand < 4200)) return;
  if (now) byHand = performance.now();
  const { editor } = mirror;
  const spot = Math.min(at, editor.state.doc.length);
  const box = editor.scrollDOM;
  const frame = box.getBoundingClientRect();
  const above = frame.height * 0.36;
  const place = editor.coordsAtPos(spot);
  // The editor has only drawn what is near. Of the rest it knows about where it is.
  if (!place) return void box.scrollTo({ top: editor.lineBlockAt(spot).top - above });
  const edge = Math.min(30, frame.height / 5);
  if (place.top >= frame.top + edge / 2 && place.bottom <= frame.bottom - edge) return;
  box.scrollBy({ top: place.top - frame.top - above, behavior: calm || now ? 'auto' : 'smooth' });
}
