// ear.js: the step in which the page listens to a song that plays near it: what it says, its buttons, and the ring that
// closes. When the microphone is open, and that it is closed again, is decided in microphone.ts.
import { asFile, BEATS, createMicrophone, isQuiet, LEAST, LISTENS } from './microphone.ts';
import { createRing } from './ring.js';

const $ = (s) => document.querySelector(s),
  KEPT = 'restrudel.heard',
  NEAR = 'Keep this device near the song.';
// Why there is no song, in a sentence. again: what the button says then; without it another try would not help
const SORRY = {
  refused: ['Your browser keeps the microphone closed for this page. Allow it there, or choose a file.', 'Try again'],
  missing: ['I cannot find a microphone here. A file works as well.', 'Try again'],
  busy: ['The microphone does not start. Is another program using it?', 'Try again'],
  insecure: ['A browser opens the microphone only for a page with https. A file works here as well.'],
  unable: ['This browser does not let me listen. A file works as well.'],
  quiet: ['I hardly hear anything. Louder, or closer?', 'Listen again'],
  left: ['The microphone closed when you went away from this page.', 'Listen again'],
  lost: ['The microphone was closed from outside.', 'Listen again'],
};

/**
 * money(): what keeps a new song from becoming code, or null. It is asked before the microphone
 * takes(file): a song was heard
 * here(): is this step to be seen?
 * moved(): something on the sheet has another size now
 */
export function createEar({ money, takes, here, moved }) {
  const microphone = createMicrophone(),
    ring = createRing($('#ring'), LISTENS * BEATS),
    box = $('.hear'),
    [head, near, deaf, soon, hark, enough, file] = [
      'h2',
      '#near',
      '#deaf',
      '#soon',
      '#hark',
      '#enough',
      '[data-choose]',
    ].map((s) => box.querySelector(s)),
    label = hark.querySelector('.label'),
    [asks, promises] = [near.textContent, soon.textContent];
  let analyser = null,
    from = 0,
    turn = 0; // counts up whenever the step begins anew

  // state: asks (nothing has happened yet), waits (for the answer of the browser), hears, reads (it is over), sorry
  function show(state, { sorry = null, again = 'Listen', library = false } = {}) {
    box.dataset.state = state;
    const hears = state === 'hears' || state === 'reads';
    head.textContent = state === 'hears' ? 'Listening' : state === 'reads' ? 'Heard' : 'Listen to a song';
    near.textContent = state === 'hears' ? NEAR : state === 'reads' ? 'Next you mark the part you like.' : asks;
    near.hidden = !!sorry;
    deaf.hidden = !sorry;
    deaf.querySelector('span').textContent = sorry ?? '';
    deaf.querySelector('button').hidden = !library;
    soon.textContent = state === 'reads' ? 'The microphone is closed.' : promises;
    soon.hidden = !!sorry;
    const pressed = document.activeElement === hark;
    hark.hidden = hears || !again;
    // not `disabled`: that would take the place of the keyboard away
    hark.setAttribute('aria-disabled', state === 'waits');
    label.textContent = again ?? '';
    enough.hidden = !hears;
    enough.disabled = true;
    file.hidden = hears || library;
    if (pressed && hark.hidden) head.focus({ preventScroll: true });
    moved();
  }

  const poor = ({ text, library }) => show('sorry', { sorry: text, again: null, library });

  function hears(levels) {
    ring.show(levels);
    const { seconds } = microphone;
    enough.disabled = seconds < LEAST;
    const rest = Math.max(1, Math.ceil(LISTENS - seconds)),
      left = `${rest} ${rest === 1 ? 'second' : 'seconds'} to go, then the microphone closes.`,
      lately = levels.slice(-3 * BEATS),
      word = lately.length === 3 * BEATS && isQuiet(lately) ? SORRY.quiet[0] : NEAR;
    if (soon.textContent !== left) soon.textContent = left;
    if (near.textContent !== word) near.textContent = word;
  }

  async function listen() {
    const mine = ++turn;
    ring.show([]);
    show('waits', { again: label.textContent });
    // whoever holds a device near a song for fifteen seconds should not learn only then that it was for nothing
    const no = await money();
    if (mine !== turn) return;
    if (no) return poor(no);
    const answer = await microphone.listen({
      begins(it) {
        analyser = it;
        from = it.context.currentTime;
        show('hears');
      },
      hears,
    });
    analyser = null;
    if (mine !== turn) return;
    if (answer.reason) {
      const [sorry, again = null] = SORRY[answer.reason];
      ring.show([]);
      return show('sorry', { sorry, again });
    }
    show('reads');
    const song = asFile(answer, new Date());
    try {
      sessionStorage.setItem(KEPT, JSON.stringify({ name: song.name.replace(/\.wav$/, ''), how: answer.how }));
    } catch {}
    takes(song);
  }

  hark.addEventListener('click', () => {
    if (box.dataset.state !== 'waits') listen();
  });
  enough.addEventListener('click', () => microphone.stop());

  return {
    /** The step begins: what will happen, before the browser asks for anything. */
    async begin() {
      const mine = ++turn;
      microphone.leave();
      ring.show([]);
      show('asks');
      const no = await money();
      if (no && mine === turn && here()) poor(no);
    },
    /** Whatever happens now, it does not listen any more. */
    leave() {
      turn++;
      analyser = null;
      microphone.leave();
    },
    /** What it hears at the moment, for the drawing: null, or an analyser, and since when. */
    get now() {
      return analyser && { analyser, from };
    },
    get radius() {
      return ring.radius;
    },
    /** What the device has done to the sound of this song, or null: it was not heard here. It is forgotten with the tab. */
    how(name) {
      try {
        const it = JSON.parse(sessionStorage.getItem(KEPT));
        return it?.name === name ? it.how : null;
      } catch {
        return null;
      }
    },
  };
}
