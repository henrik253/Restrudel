// slips.js: the slips of paper behind "More" and "Details". Nobody needs them for the first try, so
// each is one quiet word on the page until somebody asks for it.
//
//   wants   where the part is marked: what the first code should be like, and how it is made
//   anew    below the code: write it once more, on another beat or in another way
//   story   below the code: how it came about, and the code before the AI
import { DEFAULT_PEAK_DB, MAX_PEAK_DB, MIN_PEAK_DB } from '../lib/wav.ts';
import { elsewhere } from './rack.js';

// value, name, what that means, and what it means for the words above. The first one is the usual one.
const WAYS = [
  ['m2s+polish', 'Note by note, then the AI tidies it up', 'The usual way.', 'Your words count here.'],
  ['m2s', 'Note by note, without the AI', 'Exactly what was heard.', 'Your words do not count.'],
  ['llm', 'The AI writes it by itself', 'Freer and less exact.', 'Your words count here.'],
];
const EARS = [
  ['auto', 'Whoever fits the music', 'The usual way: a test of the genre decides.'],
  ['finetuned', 'The one for electronic music', 'It has learned the sound of synthesizers.'],
  ['base', 'The one for acoustic music', 'It knows pianos, guitars and orchestras.'],
];
export const [SLOWEST_BEAT, FASTEST_BEAT] = [40, 260]; // what the server takes

/** song: the piece on the sheet, or null. code: the text there. heard: how the microphone has heard it, or null. */
export function createSlips(converter, { song, code, heard }) {
  const $ = (id) => document.getElementById(id);
  const [wants, anew, story] = [$('wants'), $('anew'), $('story')];
  const first = $('first');
  const level = $('level');
  const beat = $('beat');

  /** One question with some answers to choose from. words: there is a field for them on this slip. */
  function choices(box, name, answers, words = false) {
    for (const [value, title, hint, counts] of answers) {
      const row = document.createElement('label');
      const dot = Object.assign(document.createElement('input'), { type: 'radio', name, value });
      dot.defaultChecked = value === answers[0][0];
      const text = document.createElement('span');
      const small = document.createElement('small');
      small.textContent = words ? `${hint} ${counts}` : hint;
      text.append(title, small);
      row.append(dot, text);
      box.append(row);
    }
  }
  choices($('ways'), 'way', WAYS, true);
  choices($('ears'), 'ear', EARS);
  choices($('waysagain'), 'wayagain', WAYS);
  Object.assign(level, { min: MIN_PEAK_DB, max: MAX_PEAK_DB, defaultValue: DEFAULT_PEAK_DB });
  Object.assign(beat, { min: SLOWEST_BEAT, max: FASTEST_BEAT });

  const picked = (name) => document.querySelector(`input[name="${name}"]:checked`).value;
  const unusual = (value, usual) => (value === usual ? undefined : value);

  /** What was chosen for the next part; nothing in it when all is as usual. */
  function chosen() {
    return {
      wish: first.value.trim() || undefined,
      way: unusual(picked('way'), WAYS[0][0]),
      model: unusual(picked('ear'), EARS[0][0]),
      level: unusual(Number(level.value), DEFAULT_PEAK_DB),
    };
  }

  /** The quiet word on the page also says what is not as usual, so that nothing of it is a surprise. */
  function tell() {
    const { wish, way, model, level: loud } = chosen();
    const said = [
      wish && `\u201c${wish}\u201d`,
      way && (way === 'm2s' ? 'without the AI' : 'the AI by itself'),
      model && (model === 'base' ? 'for acoustic music' : 'for electronic music'),
      loud !== undefined && `${loud} dB`,
    ].filter(Boolean);
    $('more').textContent = said.length ? `More: ${said.join(', ')}` : 'More';
    $('peak').textContent = `${level.value} dB`.replace('-', '\u2212');
  }

  for (const slip of [wants, anew, story]) {
    // a click beside the slip puts it away, like Escape
    slip.addEventListener('click', (e) => {
      if (e.target === slip) slip.close();
    });
    slip.querySelector('.away').addEventListener('click', () => slip.close());
  }

  $('more').addEventListener('click', () => wants.showModal());
  wants.addEventListener('input', tell);
  $('usual').addEventListener('click', () => {
    wants.querySelector('form').reset();
    tell();
  });

  $('rewrite').addEventListener('click', () => {
    const now = song();
    if (!now) return;
    beat.value = Math.round(now.drawn.bpm);
    const { way } = converter.getState().details ?? {};
    document.querySelector(`input[name="wayagain"][value="${way ?? WAYS[0][0]}"]`).checked = true;
    anew.showModal();
  });
  for (const [id, by] of [
    ['half', 0.5],
    ['twice', 2],
  ])
    $(id).addEventListener('click', () => {
      const next = Math.round(song().drawn.bpm * by);
      beat.value = Math.min(FASTEST_BEAT, Math.max(SLOWEST_BEAT, next));
    });
  anew.querySelector('form').addEventListener('submit', () => {
    const bpm = Number(beat.value);
    converter.rewrite({ bpm: unusual(bpm, Math.round(song().drawn.bpm)), way: picked('wayagain') });
  });

  $('details').addEventListener('click', () => {
    const { details } = converter.getState();
    if (!details) return;
    const how = heard();
    $('facts').replaceChildren(
      ...[...(how ? [['Microphone', how]] : []), ...details.facts].flatMap(([name, text]) => {
        const [dt, dd] = [document.createElement('dt'), document.createElement('dd')];
        dt.textContent = name;
        dd.textContent = text;
        return [dt, dd];
      }),
    );
    $('leftout').hidden = !details.leftOut;
    $('leftout').textContent = details.leftOut ?? '';
    for (const [id, text] of [
      ['prior', details.before],
      ['grid', details.grid],
    ]) {
      $(id).hidden = !text;
      $(id).querySelector('pre').textContent = text ?? '';
    }
    $('lay').disabled = converter.getState().changing || details.before === code();
    $('strudelcc').href = elsewhere(code());
    story.showModal();
    story.scrollTop = 0;
  });
  $('lay').addEventListener('click', () => {
    const { details } = converter.getState();
    story.close();
    if (details?.before) converter.put('the code before the AI', details.before);
  });

  tell();
  return {
    chosen,
    /** Is everything as usual? */
    get usual() {
      return Object.values(chosen()).every((x) => x === undefined);
    },
    /** Another song: what was wished for the one before does not count for it. */
    forget() {
      first.value = '';
      tell();
    },
    /** What there is to choose, for this converter and this song. */
    show({ changing, working, connected, details }) {
      $('more').hidden = !converter.rewrite;
      $('rewrite').hidden = !converter.rewrite || !song();
      $('rewrite').disabled = changing || working || !connected;
      $('details').hidden = !details || !song();
    },
  };
}
