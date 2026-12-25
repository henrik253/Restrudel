// strudel.js: Strudel's own editor on this page, the same <strudel-editor> (@strudel/repl)
// the live site uses. It is a big download (CodeMirror plus the sound engine), so it is fetched
// only when a visitor asks for it, and it is the only part of this page that needs a package.
// The code it gets is exactly the text that stands in #code, so what you read is what plays.

const rack = document.getElementById('rack');
const racked = document.getElementById('racked');
const what = document.getElementById('rackwhat');
const playBtn = document.getElementById('rackplay');

let element = null; // <strudel-editor>, once it is there
let loading = null; // the import of the package, while it runs or once it worked
let instead = null; // what stands there when the editor could not be loaded

// the bare component has no play button of its own, so this page brings one: a phone has no ctrl+enter
function showPlaying(on) {
  if (!playBtn) return;
  playBtn.textContent = on ? 'Stop' : 'Play';
  playBtn.classList.toggle('live', !!on);
}

const codeNow = () => document.getElementById('code')?.textContent ?? '';
const titleNow = () =>
  document.getElementById('title')?.textContent ||
  document.getElementById('whatcode')?.textContent ||
  'Strudel editor';

function fallback(code) {
  instead?.remove();
  const box = (instead = document.createElement('div'));
  box.className = 'instead';
  rack.classList.add('without'); // the line below the editor explains an editor that is not there
  const said = document.createElement('p');
  said.className = 'small';
  said.textContent = 'Strudel\u2019s editor could not be loaded. Here is the code; strudel.cc plays it.';
  const pre = document.createElement('pre');
  pre.textContent = code;
  const link = document.createElement('a');
  link.className = 'plain';
  link.target = '_blank';
  link.rel = 'noreferrer';
  link.textContent = 'Open in strudel.cc';
  try {
    link.href = `https://strudel.cc/#${btoa(unescape(encodeURIComponent(code)))}`;
  } catch {
    link.href = 'https://strudel.cc/';
  }
  box.append(said, pre, link);
  racked.append(box);
}

// true once the editor is there. After a failure the next press tries again.
function load(code) {
  const said = document.getElementById('rackload');
  if (said) said.hidden = false;
  return import('@strudel/repl')
    .then(() => {
      const el = document.createElement('strudel-editor');
      el.setAttribute('code', code);
      el.addEventListener('update', (e) => {
        const state = e.detail;
        if (state && typeof state.started === 'boolean') showPlaying(state.started);
      });
      racked.append(el);
      element = el;
      if (playBtn) playBtn.disabled = false;
      return true;
    })
    .catch(() => false)
    .finally(() => {
      if (said) said.hidden = true;
    });
}

async function open() {
  if (!rack || !racked) return;
  // only one thing makes a sound: stop the page's own player first
  const bar = document.getElementById('playing');
  if (bar && !bar.hidden) bar.querySelector('button')?.click();

  const code = codeNow();
  what.textContent = titleNow();
  if (typeof rack.showModal === 'function') rack.showModal();
  else rack.setAttribute('open', '');
  instead?.remove();
  rack.classList.remove('without');
  loading ??= load(code);
  if (await loading) {
    element.setAttribute('code', code);
    return;
  }
  // no internet, or a blocked download: show the code of *this* song, and let the next press try again
  loading = null;
  fallback(code);
}

function quiet() {
  try {
    void element?.editor?.stop?.();
  } catch {
    // the sound may already be gone
  }
  showPlaying(false);
}

function shut() {
  quiet();
  if (rack?.open) rack.close();
  else rack?.removeAttribute('open');
}

document.querySelectorAll('[data-strudel]').forEach((b) => b.addEventListener('click', open));
document.getElementById('rackshut')?.addEventListener('click', shut);
// Escape closes the window too, and then the sound must stop. The browser sends this event with the
// next picture it draws: on a slow device that can be after the window was opened again.
rack?.addEventListener('close', () => {
  if (!rack.open) quiet();
});
playBtn?.addEventListener('click', () => {
  void element?.editor?.toggle?.();
});
