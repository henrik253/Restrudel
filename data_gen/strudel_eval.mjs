// strudel_eval.mjs — shared "evaluate a Strudel source string" for the offline
// tooling (render_offline.mjs, extract_labels.mjs) and for the server's check of
// generated code. One code path so audio and labels can never disagree about what
// a song contains or how fast it runs.
//
// It follows the rules of strudel.cc (@strudel/core/repl.mjs), which plain
// @strudel/transpiler `evaluate` does not know (test/strudel_eval.test.mjs compares
// the two):
//   - `setcpm(x)` / `setcps(x)`  -> captured as the song tempo (no scheduler here);
//                                   `.cpm(x)` is reckoned from it
//   - `$: pattern` voices        -> transpiled to `.p(id)`: kept under their names and
//                                   stack()ed. `_x:` is muted, `S$:` plays alone, and
//                                   of two with the same name the later one counts
//   - `all(f)` / `each(f)`       -> f changes the whole song, or every voice of it
//   - `.scale(...)` etc.          -> @strudel/tonal included in the eval scope
import { evalScope, isPattern, noteToMidi, Pattern, register, reify, silence, stack, valueToMidi } from '@strudel/core';

let scopeReady = null;

/**
 * Evaluate Strudel code. Returns { pattern, cps, cpsSource, voices }. Ask the pattern
 * with `queryArc(from, to, { _cps: cps })`: loopAt, fit and splice need the tempo.
 * `context.voice` of an event is the number of its voice, from 1 on.
 *
 * `samples` is for songs that people wrote for strudel.cc: the function that gets what
 * a song says in samples(...). With it a song may also draw, and use what else the site
 * adds to Strudel. Generated code gets none of this: it has to run in our own page.
 *
 * `places: false` is for whoever only wants the events: they come without their places
 * in the code, and a long song is read about three times as fast.
 */
export async function evalStrudel(code, { defaultCps = 0.5, samples, places = true } = {}) {
  scopeReady ??= evalScope(import('@strudel/core'), import('@strudel/mini'), import('@strudel/tonal'));
  await scopeReady;

  let cps = null;
  let voices = {};
  let nameless = 0;
  const changeAll = [];
  let changeEach = null;
  const setCps = (x, per = 1) => {
    const value = Number(isPattern(x) ? x.__pure : x) / per;
    if (value > 0) cps = value;
    return silence;
  };
  Object.assign(globalThis, {
    setcps: (x) => setCps(x),
    setCps: (x) => setCps(x),
    setcpm: (x) => setCps(x, 60),
    setCpm: (x) => setCps(x, 60),
    cpm: register('cpm', (cpm, pat) => pat._fast(cpm / 60 / (cps ?? defaultCps))),
    all: (f) => (changeAll.push(f), silence),
    each: (f) => ((changeEach = f), silence),
    hush: () => ((voices = {}), (changeEach = null), silence),
  });
  if (samples) addTheSite(samples);

  const origP = Pattern.prototype.p;
  const origQ = Pattern.prototype.q;
  Pattern.prototype.p = function (id) {
    const name = String(id);
    if (name.startsWith('_') || name.endsWith('_')) return silence;
    voices[name.includes('$') ? name + nameless++ : name] = this;
    return this;
  };
  Pattern.prototype.q = () => silence; // muted: keep out of the mix

  try {
    const { evaluate } = await import('@strudel/transpiler');
    let { pattern } = await (places ? evaluate : evaluateWithoutPlaces)(code);
    const names = Object.keys(voices);
    const alone = names.filter((name) => name.length > 1 && name.startsWith('S'));
    const played = (alone.length ? alone : names).map((name, i) =>
      voices[name].withContext((context) => ({ ...context, voice: i + 1 })),
    );
    if (played.length) pattern = stack(...(changeEach ? played.map((voice) => changeEach(voice)) : played));
    else if (changeEach) pattern = changeEach(pattern);
    for (const change of changeAll) pattern = change(pattern);
    return {
      pattern,
      cps: cps ?? defaultCps,
      cpsSource: cps != null ? 'song' : 'default',
      voices: played.length || 1,
    };
  } finally {
    if (origP) Pattern.prototype.p = origP; else delete Pattern.prototype.p;
    if (origQ) Pattern.prototype.q = origQ; else delete Pattern.prototype.q;
  }
}

/**
 * Strudel keeps for every note where it stands in the code, to light it up while it
 * plays. To find that place it goes through the whole text again, once for each note.
 * Here every mini-notation text is read once, and a mistake in it is still reported
 * with its line in the song.
 */
async function evaluateWithoutPlaces(code) {
  const { evaluate, registerLanguage } = await import('@strudel/transpiler');
  const { m, mini2ast, patternifyAST } = await import('@strudel/mini');
  const trees = new Map(); // text -> its syntax tree
  const read = (text, start) => {
    if (!trees.has(text)) trees.set(text, mini2ast(`"${text}"`, start, code));
    return trees.get(text);
  };
  // The transpiler asks this for the places in every text, and calls m() where the text was.
  registerLanguage('minilang', { name: 'm', getLocations: (text, start) => (read(text.slice(1, -1), start), []) });
  globalThis.m = (text, start) => patternifyAST(read(text, start), `"${text}"`, undefined, -1); // -1: no places
  try {
    return await evaluate(code);
  } finally {
    registerLanguage('minilang', undefined);
    globalThis.m = m;
  }
}

const DRAWINGS = ['pianoroll', 'punchcard', 'wordfall', 'spiral', 'pitchwheel', 'scope', 'tscope', 'fscope', 'spectrum'];

/** What strudel.cc has on top of Strudel, as far as it can be heard (prebake.mjs in @strudel/repl). */
function addTheSite(samples) {
  globalThis.samples = samples;
  globalThis.sliderWithID = (id, value) => reify(value); // slider(0.5): where its author left it
  globalThis.window ??= { addEventListener() {} }; // a song that waits for a key: nobody presses one
  const same = function () {
    return this;
  };
  for (const name of DRAWINGS) Pattern.prototype[name] = Pattern.prototype[`_${name}`] = same;
  Pattern.prototype.midi = () => silence; // another instrument plays it
  Pattern.prototype.piano = function () {
    return this.fmap((v) => ({ ...v, clip: v.clip ?? 1 }))
      .s('piano')
      .release(0.1)
      .fmap((v) => ({ ...v, pan: (v.pan || 1) * (0.25 + Math.min(Math.round(valueToMidi(v)) / noteToMidi('C8'), 1) / 2) }));
  };
}
