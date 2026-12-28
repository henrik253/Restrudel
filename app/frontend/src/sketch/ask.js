// ask.js: the line below the code. One writes there what should be different, in words, and right
// under it stands what has become of it. Also the way back: Undo and Redo, each with the name of what
// it takes away or brings back.
//
// converter: see converter.ts. chosen: the marked piece of the code, or null. unmark: none is marked
// any more. typing: does the code stand in the editor, where one can type into it?
const HINT = 'Mark a piece to change only that.',
  // the longest one that fits
  EXAMPLES = {
    all: ['Change it: darker bass, softer drums', 'darker bass, softer drums', 'darker bass'],
    piece: ['Change the marked piece: an octave lower', 'an octave lower'],
  },
  NAMES = { all: 'What should be different?', piece: 'What should be different in the marked piece?' };
// A second tap on "Change it" lands on "Cancel", which has just taken its place.
const DOUBLE = 700;

export function createAsk(converter, { chosen, unmark, typing }) {
  const $ = (id) => document.getElementById(id);
  const form = $('ask');
  const field = $('wish');
  const change = $('askit');
  const stop = $('cease');
  const said = $('asks');
  const whole = $('unmark');
  const [undo, redo] = [$('undo'), $('redo')];
  const pencil = document.createElement('canvas').getContext('2d');
  const place = document.createComment(' the line below the code ');
  form.before(place);

  let state = converter.getState();
  let job = null; // the conversion this line is about
  let note = null; // what became of the last wish: { text, wrong }
  let about = 'all'; // what the next wish is about: everything, or the marked piece
  let asked = -Infinity;

  /** What stands there in grey, as long as there is room for it. */
  function example(kind) {
    const { font, paddingLeft, paddingRight } = getComputedStyle(field);
    pencil.font = font;
    const room = field.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight);
    return EXAMPLES[kind].find((text) => pencil.measureText(text).width < room) ?? EXAMPLES[kind].at(-1);
  }

  /** What stands below the field, and whether it is something bad. */
  function saying({ changing, connected, said: doing, words }) {
    if (changing) return { text: typing() ? `${doing}, you can type again in a moment` : doing, waits: true };
    if (!words) return note ?? { text: '' };
    if (!connected) return { text: 'No connection to the server. Trying again', waits: true, wrong: true };
    return note ?? { text: about === 'piece' ? 'Only the marked piece will change.' : HINT };
  }

  function step(button, way, name) {
    button.hidden = name === null || state.changing;
    if (name === null) return;
    button.textContent = `${way}: ${name}`;
    button.title = button.textContent;
  }

  function show(c = converter.getState()) {
    const was = state;
    state = c;
    if (was.changing && !c.changing) {
      if (c.problem && c.problem !== was.problem) note = { text: c.problem.text, wrong: true };
      else if (was.wish !== null && c.wish === null) {
        field.value = '';
        unmark();
      }
    }
    const kind = chosen() ? 'piece' : 'all';
    if (kind !== about && kind === 'piece' && !note?.wrong) note = null;
    about = kind;
    const focus = document.activeElement;
    form.classList.toggle('wordless', !c.words);
    form.classList.toggle('empty', !c.words && c.undo === null && c.redo === null);
    if (c.changing && c.wish !== null) field.value = c.wish;
    field.readOnly = c.changing;
    field.setAttribute('aria-label', NAMES[kind]);
    field.placeholder = example(kind);
    change.hidden = c.changing;
    change.disabled = !c.connected || c.working;
    stop.hidden = !c.changing;
    whole.hidden = c.changing || kind === 'all' || !c.words;
    step(undo, 'Undo', c.undo);
    step(redo, 'Redo', c.redo);
    const { text, wrong = false, waits = false } = saying(c);
    if (said.textContent !== text) said.textContent = text;
    said.classList.toggle('wrong', wrong);
    said.classList.toggle('long', text.length > 40);
    said.classList.toggle('dots', waits);
    // whoever has the focus on a button that has just gone gets the one that has come
    if (focus?.getClientRects().length || !form.contains(focus)) return;
    const next = { askit: stop, cease: change, undo: redo, redo: undo }[focus.id];
    (next && !next.hidden && !next.disabled ? next : field).focus({ preventScroll: true });
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const wish = field.value.trim();
    if (state.changing || state.working || !state.connected) return;
    if (!wish) return field.focus();
    note = null;
    asked = performance.now();
    // the keyboard of a phone lies over what is about to change
    if (matchMedia('(pointer: coarse)').matches) field.blur();
    converter.change(wish, chosen() ?? undefined);
  });
  stop.addEventListener('click', () => {
    if (performance.now() - asked > DOUBLE) converter.stop();
  });
  field.addEventListener('input', () => {
    note = null;
    show();
  });
  undo.addEventListener('click', () => converter.undo());
  redo.addEventListener('click', () => converter.redo());
  whole.addEventListener('click', () => {
    unmark();
    show();
    field.focus({ preventScroll: true });
  });

  // the room for the example changes with the window, and with the place where the line stands
  new ResizeObserver(() => {
    field.placeholder = example(chosen() ? 'piece' : 'all');
  }).observe(field);

  return {
    form,
    show,
    /** Something has become of the wish, or of a step back. */
    say(text) {
      note = text ? { text } : null;
      show();
    },
    /**
     * A song is laid on the sheet, or laid there again. Of an answer from before this page was loaded only one thing
     * is of use: which wish could not be followed, and why.
     */
    begin() {
      state = converter.getState();
      const { piece, wish, changing, problem } = state;
      if (piece.job !== job) {
        job = piece.job;
        field.value = wish ?? '';
        note = wish !== null && !changing && problem ? { text: problem.text, wrong: true } : null;
      }
      if (converter.longestWish) field.maxLength = converter.longestWish;
      show();
    },
    /** The line stands in this box, before this element; without one it stands on the page again. */
    standIn(box, before) {
      if (box) box.insertBefore(form, before);
      else place.after(form);
      show();
    },
  };
}
