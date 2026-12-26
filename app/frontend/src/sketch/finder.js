// finder.js: the line in which one looks for a piece. The line is there from the start. What it finds, the small figures and
// the library itself (shelf.js) come a moment after the page, and the index, 150 KB, when somebody touches the line
// or when the page has been quiet for two seconds. What is typed stays here: it is looked up in this browser.
const $ = (s) => document.querySelector(s),
  QUIET = 2000,
  small = matchMedia('not all and (min-width: 1000px) and (min-height: 560px)'),
  finger = matchMedia('(pointer: coarse)');

/**
 * choose(piece): somebody wants this one
 * moved(): something on the sheet has another size now
 */
export function createFinder({ choose, moved }) {
  const bench = $('#bench'),
    line = $('#find'),
    field = $('#words'),
    wipe = $('#wipe'),
    found = $('#found'),
    fits = $('#fits');
  let shelf = null,
    loading = null,
    here = false, // somebody is in the field
    leaves = 0,
    asked = 0,
    enter = false, // Enter was pressed before the first rows were there
    telling = 0;
  const asks = field.placeholder;

  // ---------------------------------------------------------------- loading
  const load = () =>
    (loading ??= import('./shelf.js').then(
      (m) => (shelf = m.createShelf({ choose, says })),
      (error) => {
        loading = null;
        throw error;
      },
    ));

  // a screen reader hears how many there are when nobody types any more
  function says(text, open) {
    field.setAttribute('aria-expanded', open);
    clearTimeout(telling);
    telling = setTimeout(() => {
      fits.textContent = text;
    }, 600);
  }

  // ---------------------------------------------------------------- what is to be seen
  const typed = () => field.value.trim() !== '';

  // Something is typed: the list lies where the rest was (lists). On a small screen, and wherever a keyboard comes up from
  // below, the field goes to the top as soon as somebody touches it, and what has nothing to do with it goes away (atop).
  // slides: false when the whole sheet is another one now, or has another size
  function look(slides = true) {
    const home = bench.dataset.step === 'home',
      lists = typed(),
      atop = home && (lists || here) && (small.matches || finger.matches),
      before = bench.className,
      was = line.getBoundingClientRect().top;
    bench.classList.toggle('lists', home && lists);
    bench.classList.toggle('atop', atop);
    document.documentElement.classList.toggle('seeking', atop);
    field.placeholder = atop ? 'Moonlight, Bach, waltz' : asks;
    found.hidden = !lists;
    wipe.hidden = !lists && !(atop && here);
    if (bench.className !== before) {
      if (atop) scrollTo(0, 0);
      moved();
      if (home && slides) glides(was);
    }
    room();
  }

  // The line does not jump to its other place, it slides there from where it was
  let slide = null;
  function glides(was) {
    slide?.cancel();
    const way = was - line.getBoundingClientRect().top;
    if (Math.abs(way) < 9 || document.documentElement.classList.contains('still')) return;
    const it = line.animate?.([{ top: `${way}px` }, { top: 0 }], {
      duration: 233,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    });
    slide = it;
    // Without a graphics chip Chrome may take seconds before it begins with it, and the line would stand on the list
    setTimeout(() => it?.cancel(), 300);
  }

  // so much of the sheet is to be seen: down to the keyboard, or to the lower end of the paper
  const view = window.visualViewport,
    BORDER = 26;
  function room() {
    if (!bench.classList.contains('atop')) return found.style.removeProperty('--free');
    const end = Math.min(view ? view.offsetTop + view.height : innerHeight, innerHeight - BORDER);
    found.style.setProperty('--free', `${Math.max(120, Math.round(end - found.getBoundingClientRect().top))}px`);
  }
  for (const k of ['resize', 'scroll']) view?.addEventListener(k, room);
  addEventListener('resize', () => look(false));

  // ---------------------------------------------------------------- looking
  async function ask() {
    const text = field.value,
      n = ++asked;
    look();
    $('#shut').hidden = true;
    if (!typed()) return void shelf?.rows(null, '');
    try {
      const it = await load(),
        result = await it.library.find(text);
      if (n !== asked) return;
      it.rows(result, text);
      room();
      if (enter) it.enter();
    } catch (error) {
      console.warn(error);
      if (n === asked) $('#shut').hidden = false;
    }
    enter = false;
  }

  field.addEventListener('focus', () => {
    clearTimeout(leaves);
    here = true;
    look();
    warm();
  });
  // a moment later: the tap that takes the focus away wants to land where it was aimed at
  field.addEventListener('blur', () => {
    leaves = setTimeout(() => {
      here = false;
      look();
    }, 250);
  });
  field.addEventListener('input', () => {
    enter = false;
    ask();
  });
  field.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!typed()) return;
      e.preventDefault();
      shelf?.step(e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (field.value) clear();
      else field.blur();
    }
  });
  line.addEventListener('submit', (e) => {
    e.preventDefault();
    if (typed() && !shelf?.enter()) enter = true;
  });
  // whoever moves the list wants to see more of it: the keyboard goes
  $('#rows').addEventListener('touchmove', () => field.blur(), { passive: true });

  function clear() {
    field.value = '';
    ask();
  }
  wipe.addEventListener('click', () => {
    if (field.value) {
      clear();
      field.focus({ preventScroll: true });
    } else {
      // a tap on a button does not close the keyboard of every phone
      field.blur();
      here = false;
      look();
    }
  });
  $('#anewer').addEventListener('click', ask);
  $('#others').addEventListener('click', () => load().then((it) => it.others()));

  // ---------------------------------------------------------------- when
  let warmed = null;
  /** Everything that a letter needs. */
  const warm = () =>
    (warmed ??= load()
      .then((it) => it.library.find(''))
      .catch((error) => {
        warmed = null;
        console.warn(error);
      }));

  let rest = 0;
  const wait = () => {
    clearTimeout(rest);
    rest = setTimeout(() => {
      for (const k of STIRS) removeEventListener(k, wait, true);
      warm();
    }, QUIET);
  };
  const STIRS = ['pointerdown', 'pointermove', 'scroll', 'keydown', 'touchmove'];

  return {
    /** The start: the eight pieces of today, and later the index. */
    begin() {
      load()
        .then((it) => it.tips())
        .catch((error) => {
          console.warn(error);
          $('.tips').hidden = true;
          moved();
        });
      for (const k of STIRS) addEventListener(k, wait, { capture: true, passive: true });
      wait();
    },
    load,
    look,
    get atop() {
      return bench.classList.contains('atop');
    },
    get lists() {
      return bench.classList.contains('lists');
    },
    get loaded() {
      return !!shelf;
    },
    heard: (name) => shelf?.heard(name),
    more: (id) => load().then((it) => it.more(id)),
  };
}
