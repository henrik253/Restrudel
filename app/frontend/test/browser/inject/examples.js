// For the runs of the examples: how long from the press to the code, whether a
// song went up, and which part of it was asked for.
window.example = {
  /** Milliseconds from the last press on "Convert" / "Turn into code" until the code stands in the page; null: not yet. */
  took: null,
  /** … and until the browser has drawn it. Without a graphics chip that can be much later. */
  drawn: null,
  uploads: 0,
  /** The part in the last request, [start, end] in seconds; null: nothing was asked yet. */
  asked: null,
  /** The button "Transform selection", or undefined. */
  transform: () => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Transform selection')),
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
  window.example.took = window.example.drawn = null;
}, true);
const since = () => Math.round(performance.now() - pressed);
new MutationObserver(() => {
  if (pressed === null || window.example.took !== null || !window.example.shown()) return;
  window.example.took = since();
  requestAnimationFrame(() => setTimeout(() => { window.example.drawn = since(); }));
}).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-stage', 'data-step'] });
const { send } = WebSocket.prototype;
WebSocket.prototype.send = function note(data) {
  if (typeof data === 'string' && data.includes('"job.create"')) {
    const { selStartSec, selEndSec } = JSON.parse(data).snippet;
    window.example.asked = [selStartSec, selEndSec];
  }
  return send.call(this, data);
};
const { open } = XMLHttpRequest.prototype;
XMLHttpRequest.prototype.open = function count(method, url, ...rest) {
  if (String(url).includes('/api/upload')) window.example.uploads += 1;
  return open.call(this, method, url, ...rest);
};
