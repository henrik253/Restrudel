// A phone whose keyboard comes up from below as soon as a field has the focus. As on an iPhone it lies over the page, which
// is not told: only visualViewport gets lower. The grey box stands for the keys, and the pointer is a finger.
const KEYS = 336;
let covered = 0;
const view = new EventTarget();
for (const [name, get] of Object.entries({
  width: () => innerWidth,
  height: () => innerHeight - covered,
  scale: () => 1,
  offsetTop: () => 0,
  offsetLeft: () => 0,
  pageTop: () => scrollY,
  pageLeft: () => scrollX,
}))
  Object.defineProperty(view, name, { get });
Object.defineProperty(window, 'visualViewport', { value: view });

const media = window.matchMedia.bind(window);
window.matchMedia = (query) =>
  query === '(pointer: coarse)' ? Object.assign(new EventTarget(), { matches: true, media: query }) : media(query);

const keys = document.createElement('div');
keys.id = 'keys';
keys.style.cssText = `position:fixed;z-index:99;inset:auto 0 0;height:${KEYS}px;background:#c9ccd2;pointer-events:none;display:none`;
const settle = () => {
  const now = document.activeElement.matches('input:not([type="file"]):not([type="range"])') ? KEYS : 0;
  if (now === covered) return;
  covered = now;
  keys.style.display = covered ? 'block' : 'none';
  view.dispatchEvent(new Event('resize'));
};
addEventListener('DOMContentLoaded', () => document.body.append(keys));
addEventListener('focusin', () => setTimeout(settle, 150));
addEventListener('focusout', () => setTimeout(settle, 50));
