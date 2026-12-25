// rack.js: the big window with Strudel's own editor (editor.ts). It opens with the code that
// stands on the sheet. For an example it is a place to try things out; what somebody changes in
// the code of a converted song stays when the window is closed.
//
// audio: the audio context of the page. now: what stands on the sheet, { title, code }.
// opens: the window is about to take the editor. stands: the editor is there; the page may put
// something between it and the foot of the window. closed: with true if the editor was there.
export function createRack(pen, { audio, now, opens, stands, closed }) {
  const $ = (id) => document.getElementById(id);
  const rack = $('rack');
  const box = $('racked');
  const playButton = $('rackplay');
  const foot = $('rackfoot');
  const HELP = foot.textContent.trim();
  let instead = null; // what stands there when the editor could not be loaded
  let seen = ''; // the text that was looked at last
  let timer = 0;
  let starting = false; // the sounds are being fetched

  // no internet, or a blocked download: show the code, and let the next press try again
  function fallback(code) {
    instead = document.createElement('div');
    instead.className = 'instead';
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
    link.href = elsewhere(code);
    instead.append(said, pre, link);
    box.append(instead);
    rack.classList.add('without'); // the line below the editor explains an editor that is not there
  }

  async function open() {
    const { title, code } = now();
    opens(); // only one thing makes a sound
    $('rackwhat').textContent = title || 'Strudel editor';
    instead?.remove();
    instead = null;
    rack.classList.remove('without');
    say(null);
    if (view) fit();
    rack.showModal();
    playButton.disabled = !pen.ready();
    $('rackload').hidden = pen.ready();
    const there = await pen.load(audio());
    $('rackload').hidden = true;
    if (!rack.open) return;
    if (!there) return fallback(code);
    seen = code;
    pen.write(code);
    pen.standIn(box);
    stands(rack, foot);
    playButton.disabled = false;
    show();
  }

  // The keyboard of a phone lies over the page. The window ends above it, so the line at its foot can be seen.
  const view = window.visualViewport;
  const fit = () => {
    const whole = document.documentElement.clientHeight;
    const near = Math.abs(view.scale - 1) < 0.01; // not when somebody has zoomed in
    const under = near ? Math.max(0, Math.round(whole - view.height - view.offsetTop)) : 0;
    rack.style.setProperty('--over', `${near ? Math.round(view.offsetTop) : 0}px`);
    rack.style.setProperty('--under', `${under}px`);
    rack.classList.toggle('keys', under > 100);
  };
  for (const kind of ['resize', 'scroll'])
    view?.addEventListener(kind, () => {
      if (rack.open) fit();
    });

  const say = (wrong) => {
    foot.textContent = wrong || HELP;
    foot.classList.toggle('wrong', !!wrong);
  };

  // The bare editor has no play button, and a phone has no ctrl+enter. So there is one here, and
  // while the music plays, a change is heard as soon as nobody has typed for a moment.
  function show() {
    const on = pen.playing() || starting;
    playButton.textContent = on ? 'Stop' : 'Play';
    playButton.classList.toggle('live', on);
    if (!rack.open || !pen.ready() || pen.codeNow() === seen) return;
    seen = pen.codeNow();
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (rack.open) say(pen.trouble(await pen.read()));
    }, 700);
  }

  async function play() {
    audio(); // the tap that unlocks the sound
    starting = true;
    show();
    const got = await pen.read();
    if (!got.fault) await pen.fetchSounds();
    if (starting && rack.open) say((got.fault ? null : await pen.play()) ?? pen.trouble(got));
    starting = false;
    show();
  }

  document.querySelectorAll('[data-strudel]').forEach((b) => b.addEventListener('click', open));
  $('rackshut').addEventListener('click', () => rack.close());
  // Escape closes the window too. The browser sends this event with the next picture it draws:
  // on a slow device that can be after the window was opened again.
  rack.addEventListener('close', () => {
    if (rack.open) return;
    starting = false;
    closed(pen.ready());
    pen.stop();
    show();
  });
  playButton.addEventListener('click', () => {
    if (!starting && !pen.playing()) return void play();
    starting = false;
    pen.stop();
    show();
  });
  return {
    get open() {
      return rack.open;
    },
    show,
  };
}

/** The address under which strudel.cc opens this code. */

export function elsewhere(code) {
  try {
    return `https://strudel.cc/#${btoa(unescape(encodeURIComponent(code)))}`;
  } catch {
    return 'https://strudel.cc/';
  }
}
