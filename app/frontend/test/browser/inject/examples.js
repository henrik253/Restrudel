// For the runs of the examples: how long from the press to the code, and
// whether a song went up.
window.example = {
  /** Milliseconds from the last press on "Convert" / "Turn into code" to the code on the page; null: not yet. */
  took: null,
  uploads: 0,
  /** The code that the page shows, without line breaks. */
  code: () => {
    const sheet = document.querySelector('.sheet.typed .cm-content') ?? document.querySelector('.sheet pre, .cm-content');
    return (sheet?.innerText ?? '').replace(/\s+/g, ' ').trim();
  },
  /** Is it there, for the visitor to see? */
  shown: () => document.querySelector('main')?.dataset.stage === 'result'
    && (document.querySelector('#bench')?.dataset.step ?? 'play') === 'play'
    && /(note|sound|s)\(/.test(window.example.code()),
};
let pressed = null;
addEventListener('click', ({ target }) => {
  if (!target.closest('#convert, .btn-primary')) return;
  pressed = performance.now();
  window.example.took = null;
}, true);
const look = () => {
  if (pressed !== null && window.example.took === null && window.example.shown()) {
    window.example.took = Math.round(performance.now() - pressed);
    pressed = null;
  }
  requestAnimationFrame(look);
};
look();
const { open } = XMLHttpRequest.prototype;
XMLHttpRequest.prototype.open = function count(method, url, ...rest) {
  if (String(url).includes('/api/upload')) window.example.uploads += 1;
  return open.call(this, method, url, ...rest);
};
