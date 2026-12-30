// For the runs of the start page: short names for what the steps
// ask, and the drawing in its smallest form, so that a machine without a
// graphics chip has time left for the page.
window.paper = {
  step: () => document.querySelector('#bench')?.dataset.step, // home, hear, pick, fold or play
  stage: () => document.querySelector('main')?.dataset.stage,
  /** What the server says about its money: ok, day or month (used up), off (no limit). null: it does not answer. */
  budget: () =>
    fetch(location.port === '5173' ? `${location.protocol}//${location.hostname}:8787/healthz` : '/healthz')
      .then((answer) => answer.json())
      .then((it) => it.budget)
      .catch(() => null),
  /** Can one read this on the page right now? */
  says: (text) => document.body.innerText.includes(text),
  /** Is this button there, and does it work? */
  can: (selector) => {
    const button = document.querySelector(selector);
    return button?.disabled === false && button.getClientRects().length > 0;
  },
  /** Which song the sheet has folded itself into. keep() makes a mark on it, and kept(): it was not drawn again since. */
  folded: () => document.querySelector('#bench').dataset.drawn,
  keep: () => (document.querySelector('#bench').dataset.drawn += ', kept'),
  kept: () => !!paper.folded()?.endsWith(', kept'),
  /** Where the code stands: in the big window, in the editor on the sheet, or there as plain text. */
  sheet: () =>
    ['#rack[open] .cm-content', '.sheet.typed .cm-content', '.sheet pre'].map((s) => document.querySelector(s)).find(Boolean),
  code: () => paper.sheet().innerText,
  /** The row below the field for words: what is going on, and the names on Undo and Redo. */
  said: () => document.querySelector('#asks').textContent,
  undo: () => (document.querySelector('#undo').hidden ? null : document.querySelector('#undo').textContent),
  redo: () => (document.querySelector('#redo').hidden ? null : document.querySelector('#redo').textContent),
  wish: () => document.querySelector('#wish').value,
  /** Is all of this on the screen now, without scrolling, and above the keys of a phone? */
  seen: (...selectors) =>
    selectors.every((selector) => {
      const box = document.querySelector(selector).getBoundingClientRect();
      return box.height > 0 && box.top >= 0 && box.bottom <= visualViewport.height + 1;
    }),
  /**
   * Scrolls through the end of the page. there: how often a line stood beyond the edge of the paper, on the board; seen:
   * how often it was to be seen there. lost: how often a line of the footer was not to be seen on the paper.
   */
  async leaves() {
    const lines = [...document.querySelectorAll('#end p, #end h2, footer p')],
      // the words of the story let every tap through, and then the browser does not name them either
      touch = Object.assign(document.createElement('style'), { textContent: '#end * { pointer-events: auto !important }' }),
      end = document.documentElement.scrollHeight - innerHeight,
      all = { there: 0, seen: 0, lost: 0 },
      shows = (line, y) => {
        const { left, right, top, bottom } = line.getBoundingClientRect();
        return top > y || bottom < y ? null : document.elementsFromPoint((left + right) / 2, y).includes(line);
      };
    document.head.append(touch);
    for (let y = end - 13 * 60; y <= end; y += 60) {
      scrollTo(0, y);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      for (const line of lines) {
        const beyond = [6, innerHeight - 6].map((rim) => shows(line, rim)).filter((seen) => seen !== null);
        all.there += beyond.length;
        all.seen += beyond.filter(Boolean).length;
        if (line.closest('footer') && [30, innerHeight - 30].some((rim) => shows(line, rim) === false)) all.lost++;
      }
    }
    touch.remove();
    return all;
  },
  /** The rows below the search line: title | composer. */
  rows: () =>
    [...document.querySelectorAll('#rows .row')].map((row) =>
      [...row.querySelectorAll('b, small')].map((e) => e.textContent.replaceAll('\u00a0', ' ')).join(' | '),
    ),
  /** What the arrow keys have marked. */
  marked: () => {
    const id = document.querySelector('#words').getAttribute('aria-activedescendant');
    const [one, ...more] = document.querySelectorAll('#rows [aria-selected="true"]');
    return one?.id === id && !more.length ? one.textContent.replaceAll('\u00a0', ' ') : null;
  },
  /** The names below the small figures of a list, and whether all of them are drawn. */
  names: (list) => [...document.querySelectorAll(`${list} .tile b`)].map((e) => e.textContent.replaceAll('\u00a0', ' ')),
  drawn: (list) => [...document.querySelectorAll(`${list} canvas`)].every((e) => e.classList.contains('drawn')),
  /** What the head of the sheet says about the piece that is open. */
  open: () =>
    ['#title', '#meter', '#credit']
      .map((s) => document.querySelector(s).innerText.replaceAll('\u00a0', ' ').trim())
      .join(' | '),
  /** Marks a piece of the code, from these words to the end of those, as one does it with the mouse. */
  mark: (from, to) => {
    const texts = document.createTreeWalker(paper.sheet(), NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (texts.nextNode()) nodes.push(texts.currentNode);
    const all = nodes.map((node) => node.data).join('');
    const begin = all.indexOf(from);
    const end = all.indexOf(to, begin) + to.length;
    if (begin < 0 || end < to.length) return 'not there';
    const place = (at) => {
      for (const node of nodes) {
        if (at <= node.length) return [node, at];
        at -= node.length;
      }
    };
    if (paper.sheet().isContentEditable) paper.sheet().focus();
    getSelection().setBaseAndExtent(...place(begin), ...place(end));
    return getSelection().toString();
  },
  /** The strokes of the highlighter stay, because one picture can take longer here than they do. false: they go. */
  stay: true,
  /** So many of them can be seen. */
  strokes: () => {
    const layer = document.querySelector('.news');
    return layer?.firstChild?.getClientRects().length && getComputedStyle(layer).opacity === '1' ? layer.childElementCount : 0;
  },
  /** Drops a file on the page: a tone of so many seconds, or, with 0, something that is no sound. */
  drop: (name, seconds) => {
    const rate = 22050;
    const samples = Int16Array.from({ length: seconds * rate }, (_, i) => 9000 * Math.sin((i / rate) * 2 * Math.PI * 440));
    const head = new DataView(new ArrayBuffer(44));
    const text = (at, s) => [...s].forEach((c, i) => head.setUint8(at + i, c.charCodeAt(0)));
    text(0, 'RIFF');
    head.setUint32(4, 36 + samples.byteLength, true);
    text(8, 'WAVEfmt ');
    head.setUint32(16, 16, true);
    [1, 1].forEach((x, i) => head.setUint16(20 + 2 * i, x, true)); // PCM, one channel
    head.setUint32(24, rate, true);
    head.setUint32(28, 2 * rate, true);
    [2, 16].forEach((x, i) => head.setUint16(32 + 2 * i, x, true));
    text(36, 'data');
    head.setUint32(40, samples.byteLength, true);
    const carried = new DataTransfer();
    carried.items.add(new File(seconds ? [head, samples] : ['a letter, not a song'], name));
    dispatchEvent(new DragEvent('drop', { dataTransfer: carried, cancelable: true }));
  },
};
new MutationObserver(() => {
  if (paper.stay) document.querySelector('.news')?.getAnimations().forEach((fade) => fade.pause());
}).observe(document, { childList: true, subtree: true });
/** From now on the browser needs so many milliseconds more to read a file. */
let slower = 0;
window.paper.readsSlower = (ms) => { slower = ms; };
const { decodeAudioData } = BaseAudioContext.prototype;
BaseAudioContext.prototype.decodeAudioData = async function decode(bytes) {
  await new Promise((go) => setTimeout(go, slower));
  return decodeAudioData.call(this, bytes);
};
const small = setInterval(() => {
  if (!window.sketch) return;
  clearInterval(small);
  window.sketch.fix(0);
}, 50);
