// shelf.js: what the library shows of itself: the rows below the search field, and the small figures to start with or to
// go on to. Loaded after the page itself, see finder.js, which knows what somebody is doing in the field.
//
//   library    the pieces themselves, see library.ts
//   rows()     the works that fit to the words, or that there are none
//   step()     marks the next row, enter() takes the marked one or the first
//   tips()     eight pieces for a day; others() the eight of the next one
//   more()     six pieces like this one
//   heard()    a piece was played: its small figure has colours from now on
import { addressOf, nameOf } from './address.ts';
import { spotted, today } from './library.ts';
import { pieces } from './pieces.js';
import { figureOn } from './small.js';
import { howMany, lastName, shorter, shortName, together } from './words.ts';

const $ = (s) => document.querySelector(s),
  SHARP = Math.min(2, window.devicePixelRatio || 1),
  ROW = 46, // so many pixels has a small figure in the list, and as many
  TILE = 64, // when it stands for itself
  KEEP = 90, // pictures of rows that are kept
  PATIENCE = 350, // so long somebody may have a slip in a word before the page says that there is nothing
  make = (tag, name, ...inside) => {
    const e = document.createElement(tag);
    if (name) e.className = name;
    e.append(...inside);
    return e;
  };

export function createShelf({ choose, says }) {
  const library = pieces(),
    box = $('#rows'),
    none = $('#none'),
    count = $('#count'),
    played = new Set(),
    pictures = new Map();
  let options = [],
    at = -1,
    now = null, // what the rows show: { result, text }
    unfolded = null, // the work whose versions are to be seen
    patience = 0,
    wanted = null, // whose neighbours are to be seen
    day = today();

  function picture(piece, size) {
    const canvas = make('canvas', 'stamp');
    canvas.width = canvas.height = Math.round(size * SHARP);
    canvas.setAttribute('aria-hidden', 'true');
    canvas.figure = piece.figure;
    figureOn(canvas, piece.figure, played.has(nameOf(piece.id)));
    return canvas;
  }
  // a row that stays while somebody types keeps its picture
  function kept(piece) {
    const one = pictures.get(piece.id);
    if (one) {
      // it was gone before its picture was ready
      if (!one.classList.contains('drawn')) figureOn(one, one.figure, played.has(nameOf(piece.id)));
      return one;
    }
    if (pictures.size >= KEEP) pictures.clear();
    const canvas = picture(piece, ROW);
    pictures.set(piece.id, canvas);
    return canvas;
  }

  // ---------------------------------------------------------------- the rows
  function underlined(tag, name, places) {
    const e = make(tag),
      text = together(name);
    let from = 0;
    for (const [a, b] of places) {
      e.append(text.slice(from, a), make('u', '', text.slice(a, b)));
      from = b;
    }
    e.append(text.slice(from));
    return e;
  }

  function option(name, id, ...inside) {
    const e = make('li', name, ...inside);
    e.id = id;
    e.setAttribute('role', 'option');
    e.setAttribute('aria-selected', 'false');
    return e;
  }

  function row(piece, text, version) {
    const [title, by] = spotted([piece.title, piece.by], text),
      e = option(
        version ? 'row version' : 'row',
        `row-${nameOf(piece.id)}`,
        kept(piece),
        make(
          'span',
          'what',
          underlined('b', piece.title, title),
          version ? make('small', '', `for ${piece.whom}`) : underlined('small', piece.by, by),
        ),
      );
    e.piece = piece;
    return e;
  }

  // Seven works at most. Where the list has a fixed place on a wide sheet, so many as have room there: it is to be read at
  // a glance, and only the versions of a work may make it longer
  function show({ result: { found, works }, text }) {
    none.hidden = true;
    box.hidden = false;
    for (;;) {
      count.textContent = howMany(found.length, works);
      lay(found, text);
      if (unfolded || found.length < 5 || box.closest('.atop') || box.scrollHeight <= box.clientHeight + 1) break;
      found = found.slice(0, -1);
    }
    says(count.textContent, true);
  }

  function lay(found, text) {
    const list = [];
    for (const { piece, versions } of found) {
      const others = versions.length - 1,
        open = unfolded === piece.work;
      list.push(row(piece, text));
      if (!others) continue;
      const e = option(
        'others',
        `versions-${piece.work}`,
        make('span', '', open ? 'fewer versions' : `${others} more version${others > 1 ? 's' : ''}`),
      );
      e.work = piece.work;
      list.at(-1).classList.add('many');
      list.push(e);
      if (open) list.push(...versions.slice(1).map((one) => row(one, text, true)));
    }
    options = list;
    box.replaceChildren(...list);
  }

  async function nothing(text) {
    const words = text.trim().replace(/\s+/g, ' ');
    $('#unfound').textContent = `“${words.length > 55 ? `${words.slice(0, 54)}…` : words}”`;
    options = [];
    box.replaceChildren();
    box.hidden = true;
    none.hidden = false;
    count.textContent = '';
    says(none.firstElementChild.innerText, false);
    const three = (await library.tips(day)).slice(0, 3);
    tiles($('#instead'), three);
  }

  /** result: from library.find, or null for an empty field */
  function rows(result, text) {
    clearTimeout(patience);
    if (!result || text !== now?.text) unfolded = null;
    now = result && { result, text };
    mark(-1);
    if (!now) {
      options = [];
      box.replaceChildren();
      count.textContent = '';
      says('', false);
    } else if (result.works) show(now);
    else patience = setTimeout(nothing, none.hidden ? PATIENCE : 0, text);
  }

  function mark(i) {
    options[at]?.setAttribute('aria-selected', 'false');
    at = i;
    const e = options[at];
    e?.setAttribute('aria-selected', 'true');
    e?.scrollIntoView({ block: 'nearest' });
    if (e) $('#words').setAttribute('aria-activedescendant', e.id);
    else $('#words').removeAttribute('aria-activedescendant');
  }

  function take(e) {
    if (e.piece) return choose(e.piece);
    unfolded = unfolded === e.work ? null : e.work;
    const i = options.indexOf(e);
    show(now);
    mark(i);
  }
  box.addEventListener('click', (event) => {
    const e = event.target.closest('li');
    if (e) take(e);
  });
  // the field keeps the focus, so the keyboard goes on working after a click into the list
  box.addEventListener('mousedown', (event) => event.preventDefault());

  // ---------------------------------------------------------------- small figures with a name
  function tile(piece) {
    const e = make(
      'a',
      'tile',
      picture(piece, TILE),
      make('b', '', together(shortName(piece.title))),
      make('small', '', lastName(piece.by)),
    );
    e.href = addressOf(piece.id, location.pathname);
    e.title = piece.title;
    e.dataset.piece = nameOf(piece.id);
    e.addEventListener('click', (event) => {
      // whoever wants a tab of its own for it gets one
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      choose(piece);
    });
    return make('li', '', e);
  }
  function tiles(list, some) {
    list.replaceChildren(...some.map(tile));
    // a name has two lines. Their letters come with the page, but a moment after its words
    (document.fonts?.ready ?? Promise.resolve()).then(() => {
      for (const name of list.querySelectorAll('b')) {
        const less = shorter(name.textContent.replaceAll('\u00a0', ' '));
        while (less.length && name.scrollHeight > name.clientHeight + 3) name.textContent = together(less.shift());
        const wide = name.scrollWidth / name.clientWidth; // Scheherazade on a tablet
        if (wide > 1)
          name.style.fontSize = `${Math.floor((parseFloat(getComputedStyle(name).fontSize) / wide) * 10) / 10}px`;
      }
    });
  }

  async function tips(which = today()) {
    const [some, size] = await Promise.all([library.tips(which), library.size()]);
    day = which;
    tiles($('#tips'), some);
    for (const e of document.querySelectorAll('[data-size]')) e.textContent = size.toLocaleString('en');
    $('.begin .many').hidden = false;
  }

  return {
    library,
    rows,
    step(by) {
      if (options.length) mark(((at + 1 + by + options.length + 1) % (options.length + 1)) - 1);
    },
    /** False: there is nothing yet that one could take. */
    enter() {
      // whoever types fast and presses Enter at once: the rows may still be those of the letters before
      const old = !!now && !now.result.works,
        e = options[at] ?? (old ? null : options[0]);
      if (e) take(e);
      else if (old && none.hidden) {
        clearTimeout(patience);
        nothing(now.text);
      }
      return !!e || old;
    },
    tips,
    others: () => tips(day + 1),
    async more(id) {
      const list = $('#likes');
      list.replaceChildren();
      wanted = id;
      const some = await library.more(id);
      if (wanted === id) tiles(list, some);
    },
    heard(name) {
      if (played.has(name)) return;
      played.add(name);
      for (const [id, canvas] of pictures) {
        if (nameOf(id) !== name) continue;
        if (canvas.isConnected) figureOn(canvas, canvas.figure, true);
        // nobody sees it: when it comes back it is made anew
        else pictures.delete(id);
      }
      for (const canvas of document.querySelectorAll(`[data-piece="${name}"] canvas`))
        figureOn(canvas, canvas.figure, true);
    },
  };
}
