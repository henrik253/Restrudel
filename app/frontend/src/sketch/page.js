// page.js: one scroll position, one clock, one picture
import { createFlower, OPEN, PAPER, pigments, SHEET, wetInk, tint } from './rose.js';
import { SONGS } from './examples.js';
import { song, dance, createPlayer, clamp, mix, smooth, ease } from './music.js';
import { figureOf, look, move } from './look.js';
import { createMarks } from './marks.js';
import { createForms } from './forms.js';
import { scribbles, bowl } from './scribble.js';
import { parts, poem } from './verse.js';
import { EXAMPLE_SONGS, fetchExample, uploadIdOf } from '../examples.ts';
import { converter, pen } from './converter.ts';
import { beatOf, secondOf, written as readNotes } from './score.ts';
import { createRack } from './rack.js';
import { createAsk } from './ask.js';
import { createStrokes } from './strokes.js';
import { createSpeed } from './speed.js';
import { createSlips } from './slips.js';
import { changesIn, inWords } from './changes.ts';
import { atTempo, cyclesOf, retimed, stepFrom, tempoOf } from './tempo.ts';
import { encodeWavPcm16Mono } from '../lib/wav.ts';
import { addressOf, nameOf, pieceIn, tabTitle } from './address.ts';
import { createEar } from './ear.js';
import { createFinder } from './finder.js';
import { HAND } from './hand.js';
import { loudest } from './microphone.ts';
import { shortName, together, years } from './words.ts';

const $ = (s, e = document) => e.querySelector(s),
  $$ = (s, e = document) => [...e.querySelectorAll(s)],
  root = document.documentElement,
  TAU = Math.PI * 2;
const canvas = $('#light'),
  scenes = $$('[data-scene]'),
  names = scenes.map((e) => e.dataset.scene),
  final = names.length - 1;
const calmQuery = matchMedia('(prefers-reduced-motion: reduce)'),
  player = createPlayer(),
  rings = new Float32Array(1024);
const FINE = [0.34, 0.45, 0.6, 0.75, 0.9, 1];
let still = calmQuery.matches,
  level = 5,
  flower = null,
  W = 0,
  H = 0,
  tall = false,
  time = 0,
  flow = 0,
  prev = 0,
  sPos = null,
  live = null,
  dirty = 3;
// The first scene is the tool. mode: home (choose a song), hear (the page listens to one), pick (mark a part of your own
// song), fold (the machine works), play (the code)
// bloom: 0 the whirlpool, 1 the drawing of the song `inBloom`; ringK: how far the rings round it are to be seen
let mode = 'home',
  full = false,
  swap = false,
  bloom = 0,
  inBloom = null,
  homeK = 1,
  seekK = 0,
  hearK = 0,
  foldK = 0,
  ringK = 0;
const bench = $('#bench'),
  header = $('header'),
  footer = $('footer'),
  inTool = () => (sPos ?? 0) < 0.5;

// The sheet. Until the first picture is there an empty one stands in, and again when a phone takes the graphics memory
// away (many tabs, a call): a canvas that nobody has drawn on yet is black. lights: how often it was made, because the
// drawing needs a while until it is ready
let lights = 0,
  empty = true;
async function makeLight() {
  const mine = ++lights;
  let made = null;
  try {
    made = await createFlower(canvas, later);
  } catch (e) {
    console.warn(e);
  }
  if (mine !== lights) return;
  flower = made;
  if (!flower) return;
  flower.rings = rings;
  if (shaped) handOver();
  dirty = 3;
}

canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  lights++;
  flower = null;
  empty = true;
  root.classList.add('no-light');
});
canvas.addEventListener('webglcontextrestored', makeLight);

// ---------------------------------------------------------------- size
// shaped: the pencil lines and the shapes of the waiting animation are there. At the start of the page their turn comes
// last, see the end of this file
let shaped = false,
  sizes = 0,
  form = { up: 0 },
  plan = null, // what the bars on the sheet show: the shapes of `form`, or the marked part of a song
  marks = null,
  tops = [],
  at = [],
  place = { x: 0, half: 100, roof: 0.9, low: 0, ends: -9 },
  topNow = null,
  squat = false,
  scoreTop = -0.3,
  foot = 0, // here the footer begins
  over = 0; // so many pixels is the workbench higher than the screen
const unit = () => Math.min(W, H) / H,
  edge = () => (tall ? 9 : squat ? 13 : 26),
  rays = () => (tall || squat ? 51 : 85),
  LEFT = { x: -0.5, y: -0.06 };
const golden = { figure: OPEN, whirl: 1, fold: 0, open: 1, tilt: -0.9, deep: 1.15, main: true };
let cup = bowl(1.15);

function resize(force) {
  const w = Math.max(innerWidth, root.clientWidth),
    h = Math.round(canvas.getBoundingClientRect().height) || innerHeight;
  if (!force && w === W && h === H) return;
  const s = sPos,
    low = lift;
  W = w;
  H = h;
  tall = W / H < 0.9;
  squat = H < 500 && !tall;
  golden.deep = tall ? 1.7 : 1.25;
  cup = bowl(golden.deep);
  golden.tilt = cup.tilt;
  const d = Math.min(devicePixelRatio || 1, 2, Math.sqrt(2.1e6 / (W * H)));
  canvas.width = Math.round(W * d);
  canvas.height = Math.round(H * d);
  dirty = 3;
  news.clear();
  if (pencil.shown) pencil.draw(pre, [rangeIn(pre, chosen.from, chosen.to)], still);
  const n = ++sizes;
  findRoom();
  if (shaped) shape();
  if (s) scrollTo(0, yOf(s) + (low * H) / 2);
  // where the words stand changes when their letters arrive
  const stood = JSON.stringify([tops, place]);
  document.fonts?.ready.then(() => {
    if (n !== sizes) return;
    findRoom();
    if (shaped && JSON.stringify([tops, place]) !== stood) shape();
  });
}

function shape() {
  const free = squat
    ? 0.62
    : Math.min(...['wave', 'notes', 'code'].map((k) => Math.min(0.86, eaves()) - tops[names.indexOf(k)])) / 2 / unit() -
      0.05;
  marks = createMarks(Math.min(W, H));
  form = createForms({
    half: tall || squat ? 0.86 : Math.min(1.25, (W / H) * 0.74),
    high: Math.min(free, tall ? 0.8 : 0.5),
    unit: Math.min(W, H),
    narrow: tall || squat,
    rays: rays(),
    marks,
  });
  scribble();
  plan = form.plan;
  shaped = true;
  handOver();
  dirty = 3;
}

function handOver() {
  flower?.setPlan(plan);
  flower?.setMarks(marks.data);
}

// where the page has to be scrolled to for this place in the story
const yOf = (s) => mix(at[Math.floor(s)] || over, at[Math.ceil(s)], s % 1);

// at: the scroll position at which every scene rests. tops: where its words begin then; 1 is the upper edge of the
// screen, -1 the lower one.
function findRoom() {
  // A small screen has no room for everything on the workbench. Then it can be scrolled like any other page, and the
  // story begins below its end
  const more = Math.round(bench.scrollHeight - scenes[1].firstElementChild.offsetHeight),
    high = more > 5 ? more : 0;
  if (high !== over) scenes[0].style.setProperty('--over', `${(over = high)}px`);
  at = scenes.map((e, i) =>
    i === 0 ? 0 : e.offsetTop + (e.offsetHeight - e.firstElementChild.offsetHeight) / (i === final ? 1 : 2),
  );
  foot = footer.offsetTop;
  // on the workbench the drawing gets the room that the words and papers leave free
  const b = bench.getBoundingClientRect(),
    r = $('.room', bench).getBoundingClientRect(),
    others = $('.likes', bench).getBoundingClientRect();
  // while somebody looks for a piece on a small screen it has none, and waits where it was
  if (r.width)
    place = {
      x: (r.left + r.right) / W - 1,
      half: Math.min(r.width / 2, W / 2 - edge() - (tall ? 9 : 21)),
      roof: Math.min(roof(), 1 - (2 * (r.top - b.top)) / H),
      low: 1 - (2 * (r.bottom - b.top)) / H,
      ends: others.height ? 1 - (2 * (others.top - b.top)) / H : -9,
    };
  if (topNow === null || still) topNow = place.low;
  scoreTop = 1 - (2 * $('#name').getBoundingClientRect().top) / H;
  tops = scenes.map((e, i) => {
    if (!i) return place.low;
    const p = e.firstElementChild,
      w = $('.words', p) ?? p;
    return 1 - (2 * (w.getBoundingClientRect().top - p.getBoundingClientRect().top)) / H;
  });
}

// ---------------------------------------------------------------- where on the page are we?
let lift = 0, // the drawing leaves with the page: below the last scene,
  rise = 0, // and on a workbench that is higher than the screen
  // Such a workbench lies on a sheet that is longer by so much. Its upper and lower edge are so far out of the screen
  longer = 0,
  up = 0,
  down = 0,
  topped = 0,
  keys = false,
  soon = 0;
const seen = [];

// While the keyboard of a phone is open, the browser moves the page as it likes, to show the field one writes in. The
// tool stays, and stands where it was when the keyboard has gone. An iPhone moves the page first and tells of its
// keyboard later: until then (soon) the tap into the field is enough
const writes = () => {
  const e = document.activeElement;
  return !!e?.matches('input, [contenteditable="true"]') && !!e.closest('#bench, dialog');
};
window.visualViewport?.addEventListener('resize', () => {
  const { height, scale } = window.visualViewport,
    open = root.clientHeight - height * scale > 144 && (keys || writes());
  if (keys && !open) scrollTo(0, 0);
  keys = open;
});
document.addEventListener(
  'focusin',
  () => {
    if (writes() && matchMedia('(pointer: coarse)').matches) soon = performance.now() + 1200;
  },
  true, // before the page follows the focus (below)
);

function position() {
  // below the last scene the drawing leaves with the page
  const y = scrollY;
  lift = (Math.max(0, y - at[final]) * 2) / H;
  rise = (clamp(y, 0, over) * 2) / H;
  if (y <= over || keys || performance.now() < soon) return 0;
  for (let i = 0; i < final; i++) {
    const from = i ? at[i] : over;
    if (y < at[i + 1]) return i + (y - from) / (at[i + 1] - from);
  }
  return final;
}

// The words of a scene stand still. They fade before the drawing begins to change, and the next ones come when it is
// done.
function words(s) {
  for (let i = 0; i <= final; i++) {
    const f = Math.abs(s - i),
      o = still ? +(f <= 0.5) : 1 - smooth((f - 0.15) / 0.13);
    if (o === seen[i]) continue;
    seen[i] = o;
    scenes[i].firstElementChild.style.opacity = o;
    if (!i) bench.style.setProperty('--go', (1 - o).toFixed(3));
    scenes[i].classList.toggle('here', o > 0.5);
  }
}

const jump = (i) => {
  goTo(i);
  sPos = i;
}; // without the way between
const goTo = (i, soft) => scrollTo({ top: at[i], behavior: soft && !still ? 'smooth' : 'auto' });
// moves the focus, not the page
let calm = false;
const quietly = (e) => {
  calm = true;
  e?.focus({ preventScroll: true });
  calm = false;
};
$('main').addEventListener('focusin', (e) => {
  if (calm) return;
  const i = scenes.indexOf(e.target.closest('[data-scene]'));
  if (i >= 0 && Math.abs(position() - i) > 0.15) goTo(i);
  // Chrome does not scroll to what gets the focus in something that stands still (.pin), although the workbench may be
  // higher than the screen
  if (!i && over && performance.now() > soon && e.target.matches(':focus-visible'))
    e.target.scrollIntoView({ block: 'nearest' });
});

// ---------------------------------------------------------------- the picture of each scene
// the header ends here, in the tool and in the story
const roof = () => 1 - (2 * (tall || squat ? 47 : 88)) / H,
  eaves = () => (tall ? 1 - (2 * 63) / H : roof());
const spot = {
  // the funnel of the whirlpool points at the headline
  whirl(top) {
    const U = Math.min(W, H) / 2,
      room = ((place.roof - top) * H) / 2 - (tall ? 44 : 34),
      high = cup.top - cup.tip,
      size = Math.min(room / (high * U), (place.half - (tall ? 13 : 34)) / (cup.half * U), 0.9);
    return {
      x: place.x,
      size,
      y: top + (-cup.tip * size * U + 5 + 0.5 * Math.max(0, room - high * size * U)) / (H / 2),
    };
  },
  // inside the ring that closes while the page listens (ring.js): the whirlpool, and what the sound makes of it
  ear(top) {
    const U = Math.min(W, H) / 2,
      inside = (0.62 * ear.radius) / U,
      size = inside / Math.hypot(cup.half, (cup.top - cup.tip) / 2),
      y = (place.roof + top) / 2;
    return { whirl: { size, y: y - ((cup.top + cup.tip) * size * U) / H }, rose: { size: 0.9 * inside, y } };
  },
  // the drawing of a song on the workbench
  bench(top) {
    const U = Math.min(W, H) / 2,
      k = unit(),
      room = (place.roof - top) / 2,
      size = clamp(Math.min(room / k / 1.13, place.half / U / 1.15), 0.21, 0.84);
    return { x: place.x, size, y: top + Math.max(size * k * 1.13, mix(size * k, room, 0.9)) };
  },
  // in the story it fills the room above the words
  rose(top, max = tall ? 0.8 : 0.56) {
    const k = unit(),
      room = (eaves() - top) / 2 - 0.01,
      size = clamp(room / k, 0.21, max);
    return { x: 0, size, y: top + 0.02 + Math.max(size * k, mix(size * k, room, 0.8)) };
  },
  shape: (top) =>
    squat ? { ...LEFT, size: 0.86 } : { size: tall ? 0.86 : 0.8, y: (Math.min(0.9, eaves() + 0.02) + top) / 2 },
  // the whole sheet
  stage: () => {
    if (!tall) return { x: 0, size: Math.min(0.56, (0.4 * W) / H), y: 0.02 };
    const room = ((roof() - scoreTop) * H) / 2;
    return { x: 0, size: Math.min(0.8, room / Math.min(W, H) / 1.13), y: (roof() + scoreTop) / 2 };
  },
};
let birth = 0; // the first seconds: the sheet is empty, then the lines come, one after another

// everything that is written on the sheet, for this size of the screen
function scribble() {
  const U = Math.min(W, H) / 2;
  scribbles({
    m: marks,
    U,
    W,
    H,
    edge: edge(),
    tall,
    low: squat,
    half: place.half,
    whirl: { ...spot.whirl(topNow), bowl: cup },
  });
}

// which groups are to be seen at this place of the page, how far each one is written, and where it stands
function written(s, act) {
  const list = [],
    G = marks?.groups;
  if (!G) return list;
  const j = Math.round(s),
    quiet = act ? 1 - act.sound : 1,
    add = (n, o) => {
      if (G[n] && (o.gain ?? 1) > 0.004) list.push({ ...G[n], ...o });
    };
  const border = { write: still ? 1 : smooth(birth * 2.6) };
  add('head', { ...border, y: (2 * up) / H });
  add('foot', { ...border, y: (-2 * down) / H });
  add('sides', { ...border, y: (up - down) / H });
  // comes: from here to here it is written; goes: from here to here it fades
  const show = (i, from = 0.45, to = 0.98, gone = 0.12, over = 0.3) => {
    const f = s - i;
    if (still) return { write: 1, gain: f > -0.5 && f <= 0.5 ? smooth(clamp((0.5 - Math.abs(f)) / 0.146)) : 0 };
    return {
      write: f >= 0 ? 1 : clamp((f + 1 - from) / (to - from)),
      gain: f <= gone ? 1 : 1 - smooth((f - gone) / (over - gone)),
    };
  };
  if (s < 1) {
    const v = show(0),
      o = spot.whirl(topNow);
    add('whirl', {
      write: still ? 1 : clamp((birth - 0.12) / 0.88),
      gain: v.gain * quiet * homeK * (1 - smooth(bloom * 3)) * away(),
      x: o.x,
      y: o.y + lift + rise,
      size: o.size / (G.whirl.made ?? o.size),
    });
  }
  const f = (n) => names.indexOf(n),
    wave = f('wave'),
    notes = f('notes'),
    code = f('code');
  if (s > wave - 1 && s < code + 1) {
    const l = figures(s)[0],
      x = l.x ?? 0,
      y = l.y + lift,
      u = Math.min(1, Math.max(0, s - notes)),
      up = form.up * smooth(clamp((u - 0.2) / 0.6)) * unit();
    if (Math.abs(s - wave) < 1) add('wave', { ...show(wave), x, y });
    if (still) {
      if (j === notes || j === code) add('notes', { ...show(j), x, y: y + (j === code ? form.up * unit() : 0) });
      if (j === code) add('code', { ...show(code), x, y: y + form.up * unit() });
    } else {
      if (s > notes - 1)
        add('notes', { write: show(notes, 0.4, 0.96).write, gain: s > code ? show(code).gain : 1, x, y: y + up });
      if (s > code - 1) add('code', { ...show(code, 0.45, 1), x, y: y + form.up * unit() });
    }
  }
  return list;
}

// a song's drawing at rest: it breathes a little. Every figure has one petal at the top
const resting = (L, k = 1) => {
  const m = move(L.a, still ? 0 : time / 5, 0, 0.4, still ? 0 : 0.3 * k);
  return {
    figure: m.figure,
    next: null,
    mix: 0,
    shift: -L.a.first,
    turn: -L.a.first * TAU + m.turn,
    lines: L.lines,
    of: L.id,
  };
};
const REST = 2.2; // so deep is a figure folded when no music plays

function rest(i) {
  const k = names[i],
    top = tops[i] ?? -0.2;
  if (!i) {
    // the workbench: a whirlpool that waits (bloom 0), or the drawing of the chosen song (bloom 1)
    const t = topNow ?? top,
      w = spot.whirl(t),
      r = spot.bench(t),
      b = bloom;
    if (hearK > 0) {
      const e = spot.ear(t);
      for (const k of ['size', 'y']) {
        w[k] = mix(w[k], e.whirl[k], hearK);
        r[k] = mix(r[k], e.rose[k], hearK);
      }
    }
    const o = {
      ...golden,
      draw: birth,
      pool: smooth((birth - 0.5) / 0.5),
      gain: away(),
      ...w,
      rose: r,
      lines: [rays(), 21],
    };
    w.y += rise;
    r.y += rise;
    o.y = w.y;
    if (mode === 'fold') return { ...o, form: [wait.wave, 0, 0], draw: still ? 1 : clamp(wait.t / 0.9), pool: 0 };
    if (b <= 0 || !inBloom) return o;
    const m = resting(inBloom);
    return {
      ...o,
      ...m,
      whirl: 1 - b,
      fold: REST * b,
      tilt: mix(golden.tilt, -0.55, b),
      cup: 0.5 + 0.05 * b,
      turn: m.turn * b,
      size: mix(w.size, r.size, b),
      y: mix(w.y, r.y, b),
      pool: o.pool * (1 - b),
    };
  }
  if (k === 'end')
    return {
      figure: OPEN,
      whirl: 0,
      fold: 0,
      open: 1,
      tilt: -0.5,
      gain: 1,
      main: true,
      show: true,
      ...(squat ? { ...LEFT, size: 0.56 } : spot.rose(top, tall ? 0.62 : 0.5)),
    };
  return {
    ...golden,
    main: false,
    ...spot.shape(top),
    form: [+(k === 'wave'), +(k === 'notes'), +(k === 'code')],
    gain: 1,
  };
}

// While somebody looks for a piece the drawing steps back: on a small screen the list takes its place. A phone held sideways
// has it on the left, where it is in nobody's way
const away = () => 1 - seekK * (finder.atop && !squat ? 1 : 0.62),
  base = (k) => (k === 'gain' || k === 'deep' ? 1 : 0);
const blend = (a, b, u) => {
  const o = { ...(u < 0.5 ? a : b), main: false };
  for (const k of ['x', 'y', 'size', 'whirl', 'fold', 'open', 'tilt', 'gain', 'deep', 'pool'])
    o[k] = mix(a[k] ?? base(k), b[k] ?? base(k), u);
  o.form = [0, 1, 2].map((i) => mix(a.form?.[i] ?? 0, b.form?.[i] ?? 0, u));
  o.lines = u < 0.5 ? a.lines : b.lines;
  return o;
};

function figures(s) {
  // without motion only finished scenes: the drawing fades at the border between two of them, and the next one comes
  // up complete
  if (still) {
    const j = Math.min(final, Math.round(s)),
      o = rest(j),
      dim = smooth(clamp((0.5 - Math.abs(s - j)) / 0.146));
    return [{ ...o, gain: (o.gain ?? 1) * dim }];
  }
  const i = Math.min(final, Math.floor(s)),
    u = smooth(clamp((s - i - 0.2) / 0.6)),
    free = 4 * u * (1 - u);
  // while the words are away, the drawing comes forward to the middle of the screen
  const near = (o) => ({ ...o, size: o.size * (1 + 0.13 * free), x: (o.x ?? 0) * (1 - free), y: mix(o.y, 0.05, free) }),
    a = near(rest(i));
  if (u <= 0 || i === final) return [a];
  return [blend(a, near(rest(i + 1)), u)];
}

// While music plays, the drawing dances, takes its colours and gets its rings.
let stage = 0;

function sounding(list, act) {
  const big = spot.stage();
  for (const l of list) {
    const shape = l.form?.some((x) => x > 0.5);
    l.smooth = l.mesh = FINE[level];
    l.lines ??= [rays(), 21];
    if (lift) l.y += lift;
    if (shape || !act) {
      if (act) l.sound = act.sound;
      if (!shape && l.of !== undefined && !act) {
        const old = kept[l.of];
        if (old) Object.assign(l, { petals: old.petals, count: 1, tones: old.tones, inked: old.inked });
      }
    } else {
      const m = act.sound,
        home = { x: l.x ?? 0, y: l.y, size: l.size, ...(l.rose ?? {}) },
        small = mix(1, tall ? 0.74 : 0.92, ringK),
        to = still
          ? home
          : {
              x: mix(home.x, big.x, stage),
              size: mix(home.size * (l.show ? 1 : small), big.size * (tall ? small : 1), stage),
              y: mix(home.y + (l.rose ? lift : 0), big.y, stage),
            };
      l.sound = m;
      if (still) {
        if (m > 0.5 || l.whirl < 0.5)
          Object.assign(l, {
            whirl: 0,
            fold: act.flat ?? REST,
            tilt: act.flat === 0 ? -0.2 : -0.45,
            x: home.x,
            y: home.y,
            size: home.size * (tall ? 0.74 : 0.92),
            figure: act.look?.a ?? act.figure,
            next: null,
            mix: 0,
            shift: act.look ? -act.look.a.first : 0,
            turn: act.look ? -act.look.a.first * TAU : 0,
          });
      } else if (l.whirl > 0.5 || l.show || act.wait) {
        const g = act.wait ? act.place : smooth(act.fold);
        Object.assign(l, {
          figure: act.figure,
          next: act.next,
          mix: act.mix,
          fold: act.fold,
          turn: act.turn,
          cup: act.cup,
          shift: act.shift,
        });
        if (act.whirl !== undefined && act.wait) l.whirl = act.whirl;
        l.size = mix(l.size, to.size, g);
        l.x = mix(l.x ?? 0, to.x, g);
        l.y = mix(l.y, to.y, g);
        l.tilt = mix(l.tilt, act.tilt - 0.12 * clamp(2 * l.whirl - 1), g);
      } else {
        const f = act.figure,
          r = l.figure;
        l.figure =
          r.kind === f.kind && r.p === f.p
            ? { ...f, q: f.q.map((x, i) => mix(r.q[i], x, m)), e: f.e.map((x, i) => mix(r.e[i], x, m)) }
            : f;
        l.next = act.next;
        l.mix = act.mix;
        l.size = to.size;
        l.x = to.x;
        l.y = to.y;
        l.fold = mix(l.fold, act.aim ?? act.fold, m);
        l.tilt = mix(l.tilt, act.tilt, m);
        l.turn = mix(l.turn ?? 0, act.turn, m);
        l.shift = act.shift;
        l.cup = mix(l.cup ?? 0.5, act.cup ?? 0.5, m);
        if (act.fold < 1) l.whirl = 0;
      }
      if (act.petals) {
        l.petals = act.petals;
        l.count = act.paint ?? 1;
      }
      l.tones = act.tones;
      l.inked = act.inked;
      if (act.look) l.lines = act.look.lines;
    }
    if (l.rose && (grip.yaw || grip.tilt)) {
      l.yaw = grip.yaw;
      l.tilt += grip.tilt;
    }
  }
  return list;
}

// Silence is pencil, sound is ink. What has been played stays on the paper: every drawing keeps the colours and the
// last rings it was given.
const kept = {};

function keep(act) {
  if (!act?.petals || !act.look || act.wait || act.show) return;
  if (!own) finder.heard(act.id);
  kept[act.look.id] = {
    petals: act.petals.map((x, i) => (i % 2 ? x : Math.min(1, x))),
    tones: act.tones.map((x, i) => (i % 4 === 3 ? 0 : i % 4 === 2 ? 1 : i % 4 === 1 ? Math.min(0.6, x) : x)),
    inked: act.inked,
    lace: { ...act.lace, now: Math.max(1, Math.round(act.lace.now)), kick: 0 },
  };
}

// The rings: born at the rim of the drawing, they grow over the whole sheet
function lacework(l, act) {
  const from = act?.lace ? act : l?.of !== undefined && kept[l.of] && mode === 'play' ? kept[l.of] : null;
  if (!l || !from?.lace || l.form?.some((x) => x > 0.01)) return null;
  const U = Math.min(W, H),
    x = l.x ?? 0,
    y = l.y,
    far = 1.06 * Math.hypot(((1 + Math.abs(x)) * W) / U, ((1 + Math.abs(y)) * H) / U),
    gain = act ? act.sound * (act.show ? act.paint : ringK) * (act.laceK ?? 1) : ringK;
  if (gain < 0.01) return null;
  return {
    ...from.lace,
    now: still ? Math.floor(from.lace.now) + 0.999 : from.lace.now,
    x,
    y,
    r0: l.size * 1.2,
    far,
    gain,
    // "More like this" has paper of its own: they fade above it, unless the music has the whole sheet
    ends: mix(-9, place.ends + rise, seen[0] * (1 - stage)),
    fades: 94 / H,
  };
}

// ---------------------------------------------------------------- a hand on the paper
// Moving it stirs the lines, also while the finger only scrolls the page; when it rests, they find their way back.
const hand = { x: 0, y: 0, k: 0, v: 0, at: 0 };

function stir(e) {
  const p = e.touches?.[0] ?? e,
    x = (2 * p.clientX) / W - 1,
    y = 1 - (2 * p.clientY) / H,
    now = performance.now();
  if (now - hand.at < 144)
    hand.v = Math.min(1, hand.v + (2.1 * Math.hypot((x - hand.x) * W, (y - hand.y) * H)) / Math.min(W, H));
  if (e.type === 'touchstart') hand.v = Math.max(hand.v, 0.7);
  hand.x = x;
  hand.y = y;
  hand.at = now;
}

addEventListener(
  'pointermove',
  (e) => {
    if (e.pointerType !== 'touch') stir(e);
  },
  { passive: true },
);
for (const k of ['touchstart', 'touchmove']) addEventListener(k, stir, { passive: true });

// Who drags across the drawing on the workbench turns it. Let go, and it turns back slowly
const grip = { on: false, x: 0, y: 0, yaw: 0, tilt: 0 };
{
  const r = $('.room', bench);
  r.addEventListener('pointerdown', (e) => {
    grip.on = true;
    grip.x = e.clientX;
    grip.y = e.clientY;
    try {
      r.setPointerCapture(e.pointerId);
    } catch {}
  });
  r.addEventListener('pointermove', (e) => {
    if (!grip.on) return;
    grip.yaw = clamp(grip.yaw + (e.clientX - grip.x) / 144, -1.3, 1.3);
    if (e.pointerType === 'mouse') grip.tilt = clamp(grip.tilt - (e.clientY - grip.y) / 233, -0.7, 0.7);
    grip.x = e.clientX;
    grip.y = e.clientY;
    dirty = 3;
  });
  for (const k of ['pointerup', 'pointercancel'])
    r.addEventListener(k, () => {
      grip.on = false;
    });
}

// ---------------------------------------------------------------- the last scene: one song after another folds the
// same sheet, without a sound
const SHOW = 8.5,
  tour = { t: 0, k: -1, song: null },
  demos = new Map(),
  demo = (id) => {
    if (!demos.has(id)) demos.set(id, song(id));
    return demos.get(id);
  };

function touring(dt) {
  if (!still) tour.t += dt;
  const list = Object.keys(SONGS),
    k = Math.floor(tour.t / SHOW) % list.length,
    u = still ? SHOW / 2 : tour.t % SHOW;
  if (k !== tour.k) {
    tour.k = k;
    tour.song = demo(list[k]);
    $('#whose').textContent = tour.song.title;
  }
  const e = smooth(u / 1.6) * (1 - smooth((u - SHOW + 1.3) / 1.2)),
    act = dance(tour.song, 7 + u, rings);
  $('#whose').style.opacity = clamp(1.6 * e);
  return Object.assign(act, { fold: act.aim * e, aim: act.aim * e, sound: e, paint: e, show: true });
}

// ---------------------------------------------------------------- the clock
// Too slow? Then fewer points, later fewer pixels. If that does not help (a phone that saves power shows 30 pictures
// a second whatever we do), take it back. Less than two pictures a second is a machine without a graphics chip: it
// gets the smallest picture, and if that does not help, one that holds still. The button that pauses the motion
// starts it again.
const speed = { n: 0, t: 0, before: 0, slow: 0, stuck: 0, done: false };

function pace(raw) {
  if (speed.done) return;
  // a single long wait is a hidden page, or Strudel that is being loaded
  if (raw <= 0.7) speed.stuck = 0;
  else if (++speed.stuck < 4) return;
  if (speed.stuck) {
    speed.stuck = 0;
    if (level > 0) {
      level = 0;
      canvas.width *= 0.6;
      canvas.height *= 0.6;
    } else {
      still = speed.done = true;
      showStill();
    }
    return;
  }
  speed.n++;
  if ((speed.t += raw) < 1.2) return;
  const fps = speed.n / speed.t;
  speed.n = speed.t = 0;
  if (time < 1.3) return;
  if (speed.before && fps < speed.before * 1.1) {
    level = Math.min(FINE.length - 1, level + speed.step);
    speed.done = true;
    return;
  }
  speed.before = 0;
  if (fps > 42) {
    speed.slow = 0;
    return;
  }
  if (fps > 24 && ++speed.slow < 2) return;
  speed.slow = 0;
  if (level > 0) {
    speed.step = Math.min(level, fps < 24 ? 2 : 1);
    level -= speed.step;
    speed.before = fps;
  } else if (canvas.width > W * 0.7) {
    canvas.width *= 0.75;
    canvas.height *= 0.75;
  } else speed.done = true;
}

addEventListener(
  'click',
  () => speed.done !== 'fixed' && Object.assign(speed, { n: 0, t: 0, before: 0, slow: 0, done: false }),
  { once: true },
);
// thin ink, as long as the colours of a song are not known
const WASH = Array.from({ length: 16 }, () => [0.76, 0.785, 0.825]).flat();
let toolSeen = true,
  // while the microphone is open the page has to answer at once, because it is the page that closes it. laden: this
  // machine needs all its time for the drawing, so that holds still as long as the ring closes
  laden = false,
  tread = 0,
  last = null,
  ending = null,
  drawn = '',
  risen = 0,
  begun = 0,
  until = Infinity,
  shot = 0;

// The last words of the story and the footer leave with the page. They end at the edges of the paper, and do not run on
// over the board. top: here e begins, once it moves
const cuts = new Map();
function trim(e, top, moves) {
  const out = Math.round(scrollY - top),
    cut = moves ? `inset(${Math.max(0, out + edge())}px -99px calc(100% - ${out + H - edge()}px))` : '';
  if ((cuts.get(e) ?? '') === cut) return;
  cuts.set(e, cut);
  e.style.clipPath = cut;
}

function frame(now) {
  requestAnimationFrame(frame);
  if (document.hidden) {
    prev = now;
    return;
  }
  // a screen with 120 pictures a second gets 60: the phone stays cool
  if (now > prev && now - prev < 10) return;
  const raw = (now - prev) / 1000;
  prev = now;
  const dt = Math.min(0.05, raw || 0),
    slow = (k) => 1 - Math.exp(-Math.min(0.6, raw || 0) / k);
  tread += (Math.min(1, raw || 0) - tread) * 0.1;
  laden = ear.now ? laden || raw > 0.25 : tread > 0.06;
  roll(slow(still ? 0.001 : 0.13));
  resize();
  const target = position(),
    tool = inTool();
  if (tool !== toolSeen) {
    toolSeen = tool;
    showBar();
  }
  topNow = still ? place.low : topNow + (place.low - topNow) * slow(0.21);
  sPos = sPos === null || still ? target : sPos + (target - sPos) * slow(0.089);
  if (Math.abs(target - sPos) < 0.0004) sPos = target;
  words(sPos);
  root.classList.toggle('below', sPos > 0.5);
  root.classList.toggle('risen', rise > 0);
  let act = null;
  const p = player.piece;
  // when the music ends or is stopped, the drawing stays; for another song the sheet is opened first
  if (ending) {
    const e = smooth((now - ending.at) / 1100);
    act = {
      ...ending.act,
      fold: ending.act.fold * (tool && mode === 'play' && !swap && bloom > 0.5 ? 1 : 1 - e),
      sound: ending.act.sound * (1 - e),
      energy: 0,
    };
    for (let i = 0; i < 1024; i++) rings[i] *= Math.exp(-dt / 0.21);
    if (e >= 1) {
      keep(ending.act);
      ending = null;
    }
  } else if (p) {
    const t = player.time;
    act = last = dance(p, t, rings);
    if (act.done || t > until + 0.6) {
      keep(act);
      stop();
      if (mode === 'pick') act = null;
    } else track(t);
  } else if (live) act = last = liveNow();
  else if (ear.now && !still && !laden) act = last = hearLive(ear.now);
  else if (coding && pen.position() !== null) act = last = codeDance();
  else {
    rings.fill(0);
    if (mode === 'fold') {
      const h = waiting(now);
      if (sPos < 1) act = h;
    } else if (sPos > final - 1) act = touring(dt);
  }
  if (still && act) for (let i = 0; i < 256; i++) rings[i * 4 + 1] = 0;
  if (busy() && sPos > final - 1 && tour.k !== -2) {
    tour.k = -2;
    $('#whose').textContent = shown.title;
    $('#whose').style.opacity = 1;
  }
  // the whole sheet belongs to the music as long as nobody scrolls away
  const music = !!(p || live || coding),
    on = music && mode !== 'pick' && Math.abs(sPos - begun) < 0.16 && (!tool || full);
  stage += ((on ? 1 : 0) - stage) * slow(still ? 0.001 : 0.72);
  concert(on);
  // in the story, and when the music has the whole sheet, the paper is as large as the screen
  longer = still || Math.abs(over - longer) < 0.5 ? over : longer + (over - longer) * slow(0.21);
  up = clamp(scrollY, 0, over) * (1 - smooth(stage)) * (1 - smooth(clamp(sPos * 2.6)));
  down = Math.max(0, longer - clamp(scrollY, 0, over)) * (1 - smooth(stage));
  const above = Math.min(edge(), Math.round(up));
  if (above !== topped) header.style.setProperty('--up', `${(topped = above)}px`);
  trim(scenes[final].firstElementChild, at[final], scrollY > at[final]);
  trim(footer, foot, scrollY + H > foot);
  // the whirlpool becomes the drawing of a song: folded by the music itself, or by hand when there is none
  if (bloom < 0.02) {
    inBloom = shown?.look ?? null;
    if (!ending) swap = false;
  }
  const bloomTo =
    mode === 'play' && shown.look && !swap && (bloom > 0.5 || (music ? act?.fold >= 1 && act.sound > 0.98 : !ending))
      ? 1
      : 0;
  bloom = still ? bloomTo : bloom + (bloomTo - bloom) * slow(0.21);
  if (Math.abs(bloomTo - bloom) < 0.004) bloom = bloomTo;
  homeK += ((mode === 'home' ? 1 : 0) - homeK) * slow(still ? 0.001 : 0.16);
  foldK += ((mode === 'fold' ? 1 : 0) - foldK) * slow(still ? 0.001 : 0.21);
  const hearTo = +(mode === 'hear' && ear.radius > 0);
  hearK = still ? hearTo : hearK + (hearTo - hearK) * slow(0.16);
  if (Math.abs(hearTo - hearK) < 0.004) hearK = hearTo;
  const seekTo = +(mode === 'home' && (finder.lists || finder.atop));
  seekK += (seekTo - seekK) * slow(still ? 0.001 : 0.13);
  if (Math.abs(seekTo - seekK) < 0.004) seekK = seekTo;
  const ringTo =
    ((music || mode === 'fold') && tool) || on
      ? 1
      : mode === 'play' && !swap && bloom > 0.5 && inBloom && kept[inBloom.id]
        ? 0.62
        : 0;
  ringK = still ? ringTo : ringK + (ringTo - ringK) * slow(0.8);
  if (Math.abs(ringTo - ringK) < 0.004) ringK = ringTo;
  if (!grip.on) {
    const back = slow(1.2);
    grip.yaw *= 1 - back;
    grip.tilt *= 1 - back;
  }
  birth = still ? 1 : Math.min(1, time / 4.236);
  hand.v *= Math.exp(-Math.min(0.6, raw || 0) / 0.42);
  hand.k = still ? 0 : hand.k + (hand.v - hand.k) * slow(0.144);
  if (!still) {
    flow += dt * 0.021 * hand.k;
    time += dt;
    flow += dt * (0.0055 + (act ? 0.004 * Math.min(4, act.energy) : 0));
  }
  if (!flower || (ear.now && laden)) return;
  const state = `${sPos} ${lift} ${rise} ${longer} ${topNow} ${mode} ${seekK} ${bloom} ${hearK} ${shown?.look?.id} ${wait.wave > 0} ${wait.song?.id} ${grip.yaw} ${grip.tilt}`,
    moves = rise !== risen || longer !== over;
  if (still && (!act || act.show) && state === drawn && dirty <= 0) return;
  drawn = state;
  risen = rise;
  dirty--;
  pace(raw);
  // a drawing moves in steps, like a flip book: twelve pictures a second at rest, more with music, all of them while
  // somebody scrolls
  const quiet =
    target === sPos &&
    !moves &&
    seekK === seekTo &&
    hand.k < 0.02 &&
    birth === 1 &&
    !ending &&
    mode !== 'fold' &&
    bloom === bloomTo &&
    hearK === hearTo &&
    ringK === ringTo &&
    Math.abs(topNow - place.low) < 0.002 &&
    Math.abs(grip.yaw) + Math.abs(grip.tilt) < 0.004;
  if (!still && quiet && dirty < 0 && now - shot < (act ? 24 : 80)) return;
  shot = now;
  const d = canvas.width / W,
    e = edge(),
    drawings = sounding(figures(sPos), act),
    main = drawings.find((l) => l.main),
    L = act?.look ?? (sPos < 1 && bloom > 0 ? inBloom : null);
  if (L) {
    L.paints ??= pigments(...L.hues);
    L.wetInk ??= wetInk(L.wet);
  }
  flower.render(
    {
      time,
      flow,
      hand,
      still,
      dpr: d,
      unit: Math.min(canvas.width, canvas.height),
      bars: rays(),
      pigments: act?.wash ? WASH : L?.paints,
      wetColour: L && act ? PAPER.wet.map((x, i) => mix(x, L.wetInk[i], act.wait ? 1 : clamp(act.sound))) : PAPER.wet,
      lace: lacework(main, act),
      room: [W / 2, (H + up - down) / 2, W / 2 - e, (H + up + down) / 2 - e],
      shift: Math.round((rise * H * d) / 2),
      tape: tall ? [34, 3, 9] : [55, 5, 13],
      marks: written(sPos, act),
    },
    drawings,
  );
  if (empty) {
    empty = false;
    root.classList.remove('no-light');
  }
}

// ---------------------------------------------------------------- the code that sounds
// Writes the code into a box, one element per note. verse: as a poem, line by line, see verse.js.
function write(box, s, verse) {
  const v = { box, verse, id: s, tokens: [], rows: [], rowOf: [], on: new Set(), row: -1 };
  for (const pieces of verse ? poem(s) : [parts(s)]) {
    const line = verse ? document.createElement('p') : document.createDocumentFragment();
    v.rows.push(line);
    for (const [x, i, changed] of pieces) {
      if (i < 0 && !changed) {
        line.append(x);
        continue;
      }
      const e = document.createElement(changed ? 'mark' : 'i');
      e.textContent = x;
      line.append(e);
      if (i >= 0) {
        v.tokens[i] = e;
        v.rowOf[i] = v.rows.length - 1;
      }
    }
  }
  box.replaceChildren(...v.rows);
  if (box === pre) for (const strokes of [news, pencil]) strokes.back(box);
  return v;
}

const lines = $('#lines'),
  tick = $('#tick'),
  meter = $('#meter'),
  name = $('#name'),
  pre = $('#code');
// news: the highlighter, over what is different in the code. pencil: over `chosen`, the piece of this text that somebody
// has marked, see marked()
const news = createStrokes('news'),
  pencil = createStrokes('pencil', { stays: true });
let chosen = null,
  verse = null,
  editor = null,
  byHand = 0,
  rollTo = null,
  rollAt = 0;
for (const k of ['wheel', 'touchmove', 'pointerdown'])
  pre.addEventListener(
    k,
    () => {
      byHand = performance.now();
      rollTo = null;
    },
    { passive: true },
  );

function roll(k) {
  if (rollTo === null) return;
  rollAt += (rollTo - rollAt) * k;
  if (Math.abs(rollTo - rollAt) < 0.7) rollAt = rollTo;
  pre.scrollTop = rollAt;
  if (rollAt === rollTo) rollTo = null;
}

// lights up the notes that sound, and moves the text so that the melody can be seen
function follow(s, t) {
  if (t < 0) return null;
  const on = new Set();
  let lead = null,
    any = null;
  for (const n of s.list) {
    if (n.t > t) break;
    if (n.lead) lead = n;
    if (n.p >= 0) any = n;
    if (t < n.t + Math.max(0.16, n.d * 0.92)) for (const i of n.spots) on.add(i);
  }
  if (lead && t < lead.t + 1.6) for (const i of lead.spots) on.add(i);
  lead ??= s.list.find((n) => n.lead) ?? any ?? s.list[0];
  if (!lead?.spots.length) return null;
  for (const v of [editor, verse]) {
    if (v?.id !== s || (v.verse && !shownConcert)) continue;
    for (const i of v.on) if (!on.has(i)) v.tokens[i]?.classList.remove('on');
    for (const i of on) if (!v.on.has(i)) v.tokens[i]?.classList.add('on');
    v.on = on;
    const spot = Math.min(...lead.spots);
    if (v.verse) {
      const row = v.rowOf[spot];
      if (row !== v.row) {
        v.rows[v.row]?.classList.remove('now');
        v.rows[row].classList.add('now');
        v.row = row;
        const h = v.rows[0].offsetHeight;
        lines.style.transform = `translateY(${lines.parentElement.clientHeight / 2 - (row + 0.5) * h}px)`;
      }
    } else if (spot !== v.row) {
      v.row = spot;
      const y = v.tokens[spot].offsetTop - pre.offsetTop,
        h = pre.clientHeight;
      const top = rollTo ?? pre.scrollTop;
      if (performance.now() - byHand > 4200 && !chosen && (y < top + 21 || y > top + h - 55)) {
        rollTo = clamp(y - h * 0.38, 0, pre.scrollHeight - h);
        rollAt = pre.scrollTop;
      }
    }
  }
  return lead;
}

let shownConcert = false;

function concert(on) {
  if (on === shownConcert) return;
  shownConcert = on;
  root.classList.toggle('concert', on);
  showBar();
  // nobody can tab into what the drawing covers
  const under = [$('main'), $('footer')];
  if (!on) for (const e of under) e.inert = false;
  if (on && document.activeElement === starter) $('#stop').focus({ preventScroll: true });
  else if (!on && $('#score').contains(document.activeElement))
    quietly(player.piece && !inTool() ? $('#playing button') : starter);
  if (on) for (const e of under) e.inert = true;
}

// ---------------------------------------------------------------- music
const bar = $('#playing'),
  barText = $('#playing span');
let starter = null;
const busy = () => !!(player.piece || live || coding);

function start(p, { from = 0, to = Infinity } = {}) {
  const was = busy() || !!ending,
    tool = inTool(),
    same = tool && bloom > 0.5 && p.look === inBloom;
  stop();
  if (same || !was) ending = null;
  if (tool && bloom > 0.02 && !same) swap = true;
  begun = tool ? 0 : sPos;
  until = to;
  time = Math.max(time, 2.618);
  player.play(p, { from, to, wait: ending || swap ? 1 : 0 });
  sounds(p);
}

// everything on the page that says what is playing
function sounds(p, code = p) {
  verse = write(lines, code, true);
  lines.style.transform = '';
  lines.style.setProperty('--n', Math.max(...verse.rows.map((e) => e.textContent.length)));
  name.textContent = p.title;
  tick.textContent = p.by ?? '';
  dye(p);
  // the second part of the drawing is seen only after some seconds, and takes a moment to make: not in the middle of the
  // music, but now that it has just begun
  later(700).then(() => p.look?.b);
  $$('[data-play]').forEach((b) => set(b, true));
  barText.textContent = p.title;
  showBar();
}

const dye = (p) => p.look && root.style.setProperty('--pigment', tint((p.look.hues[0] + p.look.hues[1]) / 2, 0.8, 0.1));
let awake = null; // the screen stays lit while music plays

function light(on) {
  if (on) awake ??= navigator.wakeLock?.request('screen').catch(() => null);
  else {
    awake?.then((l) => l?.release());
    awake = null;
  }
}

function showBar() {
  light(busy());
  const had = bar.contains(document.activeElement);
  bar.hidden = !busy() || shownConcert || inTool();
  root.classList.toggle('sounding', !bar.hidden);
  root.classList.toggle('playing', inTool() && (mode === 'play' || mode === 'fold'));
  if (had && bar.hidden) quietly(stillButton);
}

function stop() {
  player.stop();
  stopLive();
  stopCode();
  if (last && last.sound > 0.02 && !last.show) {
    ending = { act: last, at: performance.now() };
    keep(last);
  }
  last = null;
  for (const v of [verse, editor])
    if (v) {
      for (const i of v.on) v.tokens[i]?.classList.remove('on');
      v.on = new Set();
    }
  $$('[data-play], #listen').forEach((b) => set(b, false));
  showBar();
}

function set(b, on) {
  b.classList.toggle('live', on);
  const l = $('.label', b);
  if (l) l.textContent = on ? 'Stop' : b.dataset.label;
}

$$('[data-play]').forEach((b) => {
  b.dataset.label = $('.label', b)?.textContent;
  b.addEventListener('click', () => {
    if (b.classList.contains('live')) {
      leaf.plays = false;
      return stop();
    }
    starter = b;
    play();
  });
});

// plays what stands on the workbench: a piece of the library, or a converted song: the recording it was made from, or its
// code. The notes of a piece may still be on their way: then it plays as soon as they are here
function play(at = 0) {
  go('play');
  if (!own && leaf.lost) retry(true);
  else if (!own && !leaf.score) {
    player.ready();
    leaf.plays = true;
    $$('[data-play]').forEach((b) => set(b, true));
  } else if (!own) start(shown, { from: at });
  else if (original) startLive(at);
  else if (pen) startCode(at);
  else start(shown, { from: at });
}

$('#playing button').addEventListener('click', stop);
$('#stop').addEventListener('click', () => {
  full = false;
  stop();
});
// from the whole sheet back to the code, the music goes on
$('#change').addEventListener('click', () => {
  full = false;
});
document.addEventListener('visibilitychange', () => {
  const c = player.context;
  if (c) document.hidden ? c.suspend() : player.wake();
  if (!document.hidden) {
    awake = null;
    light(busy());
  }
});
document.addEventListener('keydown', (e) => {
  // Strudel's editor has keys of its own, and in a field one writes
  if ($('dialog[open]') || e.target.closest?.('.pen, #ask, #find')) return;
  if (e.key === 'Escape') {
    if (full) full = false;
    else if (inTool() && mode !== 'home') home();
    else stop();
  }
  // the space bar plays and stops
  if (e.key === ' ' && inTool() && !shownConcert && !e.target.closest('button, input, a')) {
    e.preventDefault();
    if (mode === 'pick') $('#listen').click();
    else if (mode === 'play')
      $$('[data-play]')
        .find((b) => b.getClientRects().length)
        ?.click();
  }
});

const stillButton = $('#still');
const showStill = () => {
  stillButton.setAttribute('aria-pressed', still);
  stillButton.title = still ? 'Start motion' : 'Pause motion';
  root.classList.toggle('still', still);
  dirty = 3;
};
stillButton.addEventListener('click', () => {
  still = !still;
  showStill();
});
calmQuery.addEventListener?.('change', (e) => {
  still = e.matches;
  showStill();
});
showStill();

// ---------------------------------------------------------------- the workbench
// mine: the visitor's own song { name, file, buffer, length, env, piece }; piece: what the converter made of the
// marked part, see bring()
// own: a visitor's song; original: the recording sounds, not the code
// leaf: otherwise it is a piece of the library, see fetchLeaf()
const file = $('#file');
let leaf = null,
  mine = null,
  shown = null,
  source = null,
  analyser = null,
  bins = null,
  liveK = 0,
  liveT = 0,
  liveE = 0,
  own = false,
  original = true;
const seenNow = (e) => !!e?.getClientRects().length,
  finder = createFinder({ choose: (piece) => fetchLeaf(piece), moved: () => findRoom() }),
  // the step in which the page listens. What it has heard is a song like one from a file
  ear = createEar({
    money: () => refusal(),
    takes: (song) => take(song),
    here: () => mode === 'hear',
    moved: () => {
      findRoom();
      dirty = 3;
    },
  });

// From one step to the next. In the browser's history the beginning is one entry, every piece of the library has one of
// its own with its address, and all steps with a song of one's own are one together: Back leads to the beginning, or to
// the piece before. enter: false when the browser itself has gone there, or somebody came with that address
const TITLE = document.title,
  START = location.pathname;
let homeY = 0,
  titled = TITLE;

// what stands on the tab of the browser
function entitle(piece) {
  const title = piece ? tabTitle(piece) : TITLE;
  if (title !== titled) document.title = titled = title;
}

function go(where, enter = true) {
  const from = mode;
  if (from === 'hear' && where !== 'hear') ear.leave();
  if (mode !== where) {
    news.clear();
    unmark();
    mode = where;
    if (from === 'home') homeY = scrollY;
    bench.dataset.step = where;
    $$('[data-on]', bench).forEach((e) => {
      e.hidden = !e.dataset.on.split(' ').includes(where);
    });
    if (where === 'hear') {
      $('#whatcode').textContent = '';
      mark(-1);
    }
    if (where === 'pick') {
      $('#whatcode').textContent = mine.name;
      mark(-1);
      drawPart();
      warn();
    }
    try {
      // there is nothing to go on with: a piece of the library has an address, and nobody listens without being asked
      const over = where === 'hear' || (where === 'play' && !own);
      sessionStorage.setItem('restrudel.step', over ? 'home' : where);
    } catch {}
  }
  const it = where === 'play' && !own ? leaf : null,
    address = it ? addressOf(it.id, START) : START;
  if (enter && where !== 'home' && (from === 'home' || pieceIn(location.search) !== (it?.id ?? null)))
    try {
      // deep: so many steps back is the beginning, 0 when there is none, see home()
      const { deep = 0 } = history.state ?? {};
      history.pushState({ deep: from === 'home' ? 1 : deep && deep + 1 }, '', address);
    } catch {}
  entitle(it?.piece);
  for (const word of ['#oops', '#gone', '#forgotten']) $(word).hidden = true;
  complain(where === 'pick' ? broke : null);
  returns = false;
  heed();
  finder.look(false);
  findRoom();
  dirty = 3;
  const f = document.activeElement;
  if (f !== document.body && !seenNow(f)) quietly($(`[data-on~="${where}"] h2, [data-on~="${where}"] h1`, bench));
  showBar();
}

function home() {
  full = false;
  stop();
  const came = mode !== 'home';
  go('home');
  if (!came) return;
  try {
    const { deep = 0 } = history.state ?? {};
    if (deep) history.go(-deep);
    else if (pieceIn(location.search) !== null) history.pushState(null, '', START);
  } catch {}
  scrollTo(0, homeY);
}

addEventListener('popstate', () => {
  const id = pieceIn(location.search);
  if (id !== null) {
    if (mode !== 'play' || own || leaf.id !== id) fetchLeaf(id, { enter: false });
  } else if (mode !== 'home') {
    full = false;
    stop();
    go('home');
    scrollTo(0, homeY);
  }
});
$$('[data-home]').forEach((b) => b.addEventListener('click', home));
$$('[data-hear]').forEach((b) =>
  b.addEventListener('click', () => {
    stop();
    go('hear');
    ear.begin();
  }),
);
$$('[data-tool], #open').forEach((b) =>
  b.addEventListener('click', () => {
    jump(0);
    quietly($(mode === 'home' ? '.hello h1' : '#title'));
  }),
);
// one step back, and the marked part is still marked
$('#halt').addEventListener('click', () => {
  if (hurry) return hurry();
  asked = null;
  halted = true;
  converter.stop();
  stop();
  go('pick');
});
const mods = { fast: false, back: false, synth: false },
  tidy = () => {
    for (const k in mods) mods[k] = false;
    own = false;
  };

// A piece of the library is chosen: somebody has tapped its row or its small figure, or came with its address. There is
// nothing to wait for: its figure begins to grow from the numbers of the index, and when the notes are here, a moment
// later, the code writes itself. id: a number, or the name of one that is written by hand. piece: what the index
// knows of it. score: its notes. plays: Play was pressed before they were here
const handmade = (id) => ({ id, piece: HAND[id], score: SONGS[id], plays: false });

async function fetchLeaf(which, { enter = true, plays = false } = {}) {
  const id = which?.id ?? which,
    it = HAND[id] ? handmade(id) : { id, piece: which?.id ? which : null, score: null, plays: false },
    here = () => leaf === it && !own && mode === 'play';
  // who listens goes on listening
  it.plays = plays || (enter && mode === 'play' && busy());
  if (it.plays) player.ready();
  if (!inTool()) jump(0);
  full = false;
  stop();
  tidy();
  leaf = it;
  layLeaf();
  go('play', enter);
  scrollTo(0, 0);
  // the small figure that was tapped goes away with its five neighbours
  if (document.activeElement?.closest('#likes')) quietly($('#title'));
  starter = $$('[data-play]').find(seenNow) ?? starter;
  begins();
  try {
    const { library } = await finder.load();
    if (!it.piece) {
      it.piece = await library.about(id);
      if (!here()) return;
      if (!it.piece) return nowhere();
      layLeaf();
      entitle(it.piece);
    }
    if (!it.score) {
      const score = await library.open(id);
      if (!score) throw new Error(`there are no notes for ${id}`);
      it.score = { ...score, id: nameOf(id) };
      if (!here()) return;
      layLeaf();
      begins();
    }
    // the others need the index, and that has time
    await finder.more(id);
  } catch (error) {
    console.warn(error);
    if (!here()) return;
    if (it.score) $('.likes').hidden = true;
    else {
      it.plays = false;
      it.lost = true;
      stop();
      return layLeaf();
    }
  }
  if (here()) findRoom();
}

// an address that leads to nothing: the beginning, and a word about it
function nowhere() {
  try {
    history.replaceState(null, '', START);
  } catch {}
  leaf = handmade('elise');
  edit();
  go('home');
  $('#gone').hidden = false;
  findRoom();
}

// as much of it on the workbench as is known by now
function layLeaf() {
  const { id, piece, score, lost } = leaf,
    before = inBloom;
  bench.classList.toggle('coming', !score);
  bench.classList.toggle('lost', !!lost);
  $('#comes').hidden = !!score || !!lost;
  $('#lost').hidden = !lost;
  for (const box of [$('#mods'), $('.tools')]) box.inert = !score;
  if (score) edit();
  else {
    const it = {
      id: nameOf(id),
      title: piece?.title ?? '',
      by: piece?.by ?? '',
      look: piece && sketched(piece),
      code: '',
      spots: [],
      list: [],
    };
    put(it, it, piece ? `${piece.by}, ${years(piece)}` : '');
  }
  // the figure from the index and the one from the notes are the same: it goes on growing
  if (before?.id === `sketch${id}` && shown.look) inBloom = shown.look;
  else if (bloom > 0.02 && before !== shown.look) swap = true;
  // on the way to this step go() finds the places
  if (mode === 'play') findRoom();
}

// the notes are here: the code writes itself, and whoever has asked for it hears it
function begins() {
  if (!leaf.score) return;
  writeItself();
  if (leaf.plays) start(shown);
  leaf.plays = false;
}

// the drawing of a piece whose notes are not here yet. The index has its figure and its colours; how many lines the
// pencil draws is nearly always this
function sketched({ id, figure }) {
  const { p, hues } = figure;
  return {
    id: `sketch${id}`,
    // measured when it is drawn, not while the finger waits
    get a() {
      return figureOf(figure);
    },
    hues,
    wet: (hues[0] + hues[1]) / 2 + 180,
    lines: [p * Math.max(3, Math.round(56 / p)), 13],
  };
}

// if a part of the page itself is missing, only a new start helps: the address knows the piece
const retry = (plays) =>
  finder.loaded ? fetchLeaf(leaf.piece ?? leaf.id, { enter: false, plays }) : location.reload();
$('#retry').addEventListener('click', () => retry(false));
$$('[data-code]').forEach((b) => b.addEventListener('click', () => fetchLeaf(b.dataset.code, { plays: true })));
$('#full').addEventListener('click', () => {
  full = true;
  starter = $('#full');
  if (!busy()) play();
});

// puts a song on the workbench. s: what the drawing follows; code: what stands on the sheet, for an example the same;
// line: the words below the title
function put(s, code, line) {
  const was = editor?.id;
  shown = s;
  editor = write(pre, code, false);
  if (was?.id !== code.id) {
    rollTo = null;
    pre.scrollTop = 0;
  }
  $('#title').textContent = own ? s.title : together(s.title);
  $('#whatcode').textContent = own ? s.title : shortName(s.title);
  $('#title').style.setProperty('--n', s.title.length);
  meter.textContent = line;
  dye(s);
  pre.classList.toggle('long', own);
  bench.classList.toggle('mine', own);
  $$('[data-own]').forEach((e) => {
    e.hidden = !own;
  });
  $$('[data-leaf]').forEach((e) => {
    e.hidden = own;
  });
  $('[data-home]').textContent = own ? 'New song' : 'Find another';
  if (!own) credit();
  $('#mods').hidden = own && !!pen;
  slips.show(converter.getState());
  $$('[data-mod]').forEach((b) => b.setAttribute('aria-pressed', mods[b.dataset.mod]));
  which();
  blame();
  stand();
}

function edit() {
  const { id, piece, score } = leaf,
    s = song(HAND[id] ? id : score, { ...mods, rounds: HAND[id] ? 13 : score.rounds, figure: piece.figure });
  put(s, s, `${piece.by}, ${years(piece)}`);
}

// who has written down the notes, and where the original is
function credit() {
  const { id, score } = leaf,
    source = HAND[id]?.source ?? score?.source,
    link = Object.assign(document.createElement('a'), {
      href: source ?? '',
      target: '_blank',
      rel: 'noreferrer',
      textContent: HAND[id] ? 'Written by hand' : 'Notes typed by volunteers',
    });
  $('#credit').replaceChildren(
    source ? link : link.textContent,
    HAND[id] ? ' from a free score of the Mutopia Project' : ', from PDMX, CC BY 4.0',
  );
}

const which = () =>
  $$('[data-which]').forEach((b) => b.setAttribute('aria-pressed', (b.dataset.which === 'original') === original));
// The recording or the code, from now on. The music goes on at the same place; that is counted in beats, because the
// code may have another tempo by now
function hears(recording) {
  const { piece } = mine,
    at = busy() ? Math.max(0, now() % shown.round) : null,
    beats = at === null ? null : original ? Math.max(0, beatOf(piece, at)) : at / shown.sec;
  original = recording;
  if (recording) for (const k in mods) mods[k] = false;
  if (beats !== null) {
    stop();
    ending = last = null;
  }
  bring();
  if (beats !== null) play(recording ? secondOf(piece, beats) : beats * shown.sec);
}

$$('[data-which]').forEach((b) =>
  b.addEventListener('click', () => {
    if (original !== (b.dataset.which === 'original')) hears(!original);
  }),
);
const now = () => (player.piece ? player.time : live ? liveTime() : coding ? codeTime() : 0);

// 1. mark the part you like: the whole song, and twenty-one seconds of it larger; the marked part is dragged as a
// whole or by its edges
const whole = $('#whole'),
  strip = $('#strip'),
  part = $('#part'),
  frameBox = $('#shown'),
  SPAN = 21;
let view = 0,
  a = 0,
  len = 8;
const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`,
  total = () => mine.length,
  span = () => Math.min(SPAN, total());

function envelope(m) {
  // how loud the song is, twenty values per second
  const n = Math.ceil(m.length * 20),
    v = new Float32Array(n),
    d = m.buffer.getChannelData(0),
    k = m.buffer.sampleRate / 20;
  for (let i = 0; i < n; i++) {
    let e = 0,
      c = 0;
    for (let j = Math.floor(i * k); j < (i + 1) * k && j < d.length; j += 23, c++) e += Math.abs(d[j]);
    v[i] = c ? e / c : 0;
  }
  let top = 1e-9;
  for (const x of v) top = Math.max(top, x);
  return v.map((x) => (x / top) ** 0.8);
}

function bars(box, from, to, gold) {
  const d = Math.min(devicePixelRatio || 1, 2),
    w = (box.width = Math.round(box.clientWidth * d)),
    h = (box.height = Math.round(box.clientHeight * d)),
    x = box.getContext('2d'),
    n = Math.round(box.clientWidth / 4),
    e = mine.env;
  for (let i = 0; i < n; i++) {
    const t0 = from + ((to - from) * i) / n,
      t1 = from + ((to - from) * (i + 1)) / n;
    let m = 0.03;
    for (let k = Math.floor(t0 * 20); k <= t1 * 20 && k < e.length; k++) m = Math.max(m, e[k]);
    const mid = (t0 + t1) / 2;
    x.fillStyle = gold && mid >= a && mid <= a + len ? '#14203a' : '#a9aeb2';
    x.fillRect(((i + 0.2) / n) * w, (h * (1 - m)) / 2, (w / n) * 0.6, h * m);
  }
}

function drawPart() {
  // another part is marked: what was wrong with the last one is over, but there is no more money than before
  complain(broke);
  len = clamp(len, Math.min(converter.shortest, total()), Math.min(converter.longest, total()));
  a = clamp(a, 0, total() - len);
  if (a < view) view = a;
  if (a + len > view + span()) view = a + len - span();
  view = clamp(view, 0, total() - span());
  bars($('canvas', whole), 0, total(), true);
  bars($('canvas', strip), view, view + span(), true);
  whole.hidden = total() <= SPAN + 0.5;
  part.style.left = `${((a - view) / span()) * 100}%`;
  part.style.width = `${(len / span()) * 100}%`;
  frameBox.style.left = `${(view / total()) * 100}%`;
  frameBox.style.width = `${(span() / total()) * 100}%`;
  $('#range').textContent = `${mmss(a)} to ${mmss(a + len)}, ${len.toFixed(1).replace('.0', '')} seconds`;
  const tell = (e, v) => {
    e.setAttribute('aria-valuenow', v.toFixed(1));
    e.setAttribute('aria-valuetext', `${v.toFixed(1)} seconds`);
    e.setAttribute('aria-valuemin', 0);
    e.setAttribute('aria-valuemax', total().toFixed(1));
  };
  tell($('#left'), a);
  tell($('#right'), a + len);
  tell(whole, a);
}

const pull = {
  left: (d, s) => {
    const b = s.a + s.len;
    a = clamp(s.a + d, Math.max(0, b - converter.longest), b - converter.shortest);
    len = b - a;
  },
  right: (d, s) => {
    len = clamp(s.len + d, converter.shortest, Math.min(converter.longest, total() - s.a));
  },
  part: (d, s) => {
    a = s.a + d;
  },
  whole: (d, s) => {
    a = s.a + d;
    view = s.view + d;
  },
};

function drag(box, how, scale) {
  box.addEventListener('pointerdown', (e) => {
    const keep = [a, len, view],
      kind = typeof how === 'function' ? how(e) : how,
      s = { x: e.clientX, a, len, view };
    if (!kind) return;
    e.preventDefault();
    e.stopPropagation();
    box.setPointerCapture(e.pointerId);
    const playing = player.piece || live;
    const move = (m) => {
        pull[kind]((m.clientX - s.x) * scale(), s);
        drawPart();
      },
      up = (m) => {
        if (m.type === 'pointercancel') {
          [a, len, view] = keep;
          drawPart();
        }
        box.removeEventListener('pointermove', move);
        box.removeEventListener('pointerup', up);
        box.removeEventListener('pointercancel', up);
        if (playing) hear();
      };
    box.addEventListener('pointermove', move);
    box.addEventListener('pointerup', up);
    box.addEventListener('pointercancel', up);
  });
}

// a finger that starts at the edge of the screen moves the mark and does not leave the page
for (const box of [strip, whole])
  box.addEventListener(
    'touchstart',
    (e) => {
      const x = e.touches[0].clientX;
      if (e.cancelable && (x < 34 || x > innerWidth - 34)) e.preventDefault();
    },
    { passive: false },
  );
const perStrip = () => span() / strip.clientWidth,
  perWhole = () => total() / whole.clientWidth;
drag($('#left'), 'left', perStrip);
drag($('#right'), 'right', perStrip);
drag(part, 'part', perStrip);
drag(
  strip,
  (e) => {
    a = view + (e.clientX - strip.getBoundingClientRect().left) * perStrip() - len / 2;
    drawPart();
    return 'part';
  },
  perStrip,
);
drag(
  whole,
  (e) => {
    const t = (e.clientX - whole.getBoundingClientRect().left) * perWhole();
    if (t < view || t > view + span()) {
      const d = t - span() / 2 - view;
      view += d;
      a += d;
      drawPart();
    }
    return 'whole';
  },
  perWhole,
);
for (const k of ['left', 'right'])
  $('#' + k).addEventListener('keydown', (e) => {
    const d = { ArrowLeft: -0.1, ArrowDown: -0.1, ArrowRight: 0.1, ArrowUp: 0.1, PageDown: -1, PageUp: 1 }[e.key];
    if (!d) return;
    e.preventDefault();
    pull[k](d, { a, len, view });
    drawPart();
  });
whole.addEventListener('keydown', (e) => {
  const d = {
    ArrowLeft: -1,
    ArrowDown: -1,
    ArrowRight: 1,
    ArrowUp: 1,
    PageDown: -10,
    PageUp: 10,
    Home: -total(),
    End: total(),
  }[e.key];
  if (!d) return;
  e.preventDefault();
  pull.whole(d, { a, len, view });
  drawPart();
});

// Is there money for a new song? Whoever marks a part should know that before, and not only after pressing the button. An
// example that is ready costs nothing. broke: what the page says about it as long as this song is here
let broke = null,
  purse = null;
const refusal = () => {
  if (!purse) {
    const mine = (purse = Promise.resolve(converter.refuses?.() ?? null));
    // the answer is good for a moment: from choosing a song to marking it
    mine.finally(() => setTimeout(() => purse === mine && (purse = null), 4000));
  }
  return purse;
};

async function warn() {
  const song = mine,
    no = converter.getState().marked ? null : await refusal();
  if (mine !== song || mode !== 'pick') return;
  const before = broke;
  broke = no;
  if (no && complaint === before) complain(no);
}

// An example says itself which part of it is the best one to begin with. In what the page has heard it is the loudest one:
// at the beginning somebody may still have been looking for the button on the other device
const best = () => {
  const from = ear.how(mine.name) === null ? null : loudest(mine.env, 8, 20);
  return converter.getState().marked ?? (from === null ? null : { start: from, end: from + 8 });
};

// after a song that the page has heard one listens again, and does not look for another file
const offers = () => {
  const heard = ear.how(mine.name) !== null;
  $('#rehear').hidden = !heard;
  $('.mark [data-choose]').hidden = heard;
};

function markPart(marked) {
  a = marked?.start ?? 0;
  len = marked ? marked.end - a : 8;
}

function openSong(next) {
  full = false;
  stop();
  mine = next;
  mine.env = envelope(mine);
  $('#song').textContent = next.name;
  slips.forget();
  offers();
  view = 0;
  broke = null;
  markPart(best());
  back = false;
  if (!inTool()) jump(0);
  if (mode === 'pick') {
    complain(null);
    drawPart();
    warn();
    findRoom();
  } else go('pick');
  heed();
}

$$('[data-choose]').forEach((b) => b.addEventListener('click', () => file.click()));
file.addEventListener('change', () => {
  const f = file.files[0];
  file.value = '';
  take(f);
});
const UNREAD = 'This file could not be read. Is it an mp3 or wav?',
  oops = (text = UNREAD) => {
    if (!inTool()) jump(0);
    if (mode !== 'home') home();
    $('#oops').textContent = text;
    $('#oops').hidden = false;
    findRoom();
    $('#oops').focus({ preventScroll: true });
  };
// newest: what was chosen last, a file or the sample. taking: it is still being read
const called = (f) => f.name.replace(/\.[^.]+$/, '');
let taking = false,
  newest = null;

// The first song goes to the server at once, while it is still being read here: until a part is marked it is often
// there. The next one waits until it has been read: a wrong file must not cost the visitor the song that is here, or
// its code. known: the server has it already, under this id
async function take(f, known = null) {
  if (!f) return;
  const c = player.ready(),
    first = !converter.getState().file;
  newest = f;
  taking = true;
  returns = false;
  asked = null;
  ear.leave();
  refusal();
  $('#song').textContent = `Reading ${called(f)}`;
  $('#oops').hidden = true;
  if (first) converter.pick(f, known);
  else heed();
  let buffer = null;
  try {
    buffer = await c.decodeAudioData(await f.arrayBuffer());
  } catch (e) {
    console.warn(e);
  }
  // another one has been chosen since
  if (newest !== f) return;
  taking = false;
  const wrong = !buffer
    ? UNREAD
    : buffer.duration < converter.shortest
      ? `This song is only ${buffer.duration.toFixed(1)} seconds long. At least ${converter.shortest} are needed.`
      : null;
  if (wrong) {
    if (first) converter.forget();
    else if (mine) $('#song').textContent = mine.name;
    heed();
    return oops(wrong);
  }
  if (!first) converter.pick(f, known);
  openSong({ name: called(f), file: f, buffer, length: buffer.duration });
}

// a file may be dropped anywhere
for (const k of ['dragover', 'drop'])
  addEventListener(k, (e) => {
    e.preventDefault();
    if (k === 'drop') take(e.dataTransfer?.files[0]);
  });
// no file at hand? A recording that the server has as well, and with every press the next one of the list. A page that
// may not load anything makes a short one itself
let samples = 0;
$('#sample').addEventListener('click', async ({ currentTarget: it }) => {
  if (it.disabled) return;
  const offer = it.textContent,
    example = EXAMPLE_SONGS[samples++ % EXAMPLE_SONGS.length],
    turn = (newest = { name: `${example.title}.mp3` });
  it.disabled = true;
  it.textContent = 'Loading a recording';
  player.ready();
  try {
    const f = await fetchExample(example).catch(() => null),
      own = f ?? (await recording());
    if (newest === turn) take(own, f && uploadIdOf(example));
  } finally {
    it.disabled = false;
    it.textContent = offer;
  }
});

async function recording() {
  const b = await player.record(song('elise', { rounds: 2 })),
    l = b.getChannelData(0),
    r = b.getChannelData(1),
    mono = l.map((x, i) => (x + r[i]) / 2);
  return new File([encodeWavPcm16Mono(mono, b.sampleRate)], 'F\u00fcr Elise, a recording.wav', { type: 'audio/wav' });
}
const listen = $('#listen');
listen.dataset.label = 'Play';

function hear() {
  stop();
  starter = listen;
  startLive();
  set(listen, true);
}

listen.addEventListener('click', () => (busy() ? stop() : hear()));

// 2. While the machine works: the marked part is drawn as a wave and rolls itself up. Then the sheet looks for the
// shape of the song: in pencil it folds itself with one formula after another,
// moved by the tones that can be heard at once, and every bar leaves a ring. That goes on until the notes are known:
// then the sheet folds into the drawing of this song, and only now the colours come. The code may still be written then,
// and when it is there, the drawing stays as it is.
const ROLL = 2.9,
  OPENS = 1.5,
  TRY = 3.6,
  FOLDS = 3.2,
  wait = { at: 0, t: 0, wave: 0, rough: null, tries: [], song: null, from: 0, ends: 0, notes: null, broke: false };

// a rough song out of the strongest tones, only for the drawing
function roughly(tones, sec) {
  const bars = Math.max(1, Math.round(sec / 2)),
    bpm = (bars * 240) / sec,
    one = 60 / bpm,
    at = (t) => Math.round((t / one) * 100);
  wait.rough = song({
    id: `rough${Math.round(performance.now())}`,
    title: '',
    bars,
    beat: 4,
    bpm,
    rounds: Math.ceil(180 / sec),
    notes: tones.map((x, i) => [
      at(x.t),
      Math.max(12, at((tones[i + 1]?.t ?? sec) - x.t)),
      x.p,
      Math.round(100 * x.v),
      1,
      0,
    ]),
  });
  wait.tries = wait.rough.look.all();
}

// the strongest tone at every moment at which the part gets louder: quick and rough, only for the drawing
function tonesOf(m, from, to) {
  const d = m.buffer.getChannelData(0),
    k = Math.max(1, Math.round(m.buffer.sampleRate / 6000)),
    rate = m.buffer.sampleRate / k,
    N = 900,
    out = [];
  let before = 0;
  for (let i = Math.floor(from * 20); i < to * 20 - 2; i++) {
    const e = m.env[i] ?? 0,
      up = e - before;
    before = e;
    if (up < 0.06 || (out.length && i / 20 - from - out.at(-1).t < 0.14)) continue;
    const at = Math.floor((i / 20 + 0.02) * m.buffer.sampleRate);
    let best = [0, 60];
    for (let p = 40; p < 88; p++) {
      const w = (TAU * 440 * 2 ** ((p - 69) / 12)) / rate;
      let re = 0,
        im = 0;
      for (let n = 0; n < N; n++) {
        const x = (d[at + n * k] ?? 0) * (1 - Math.cos((TAU * n) / N));
        re += x * Math.cos(w * n);
        im += x * Math.sin(w * n);
      }
      const s = Math.hypot(re, im) * (1.4 - (p - 40) * 0.012);
      if (s > best[0]) best = [s, p];
    }
    out.push({ t: Math.max(0, i / 20 - from), p: best[1], v: clamp(0.4 + e) });
  }
  return out.length ? out : [0, 1, 2, 3].map((i) => ({ t: (i * (to - from)) / 4, p: [48, 60, 64, 67][i], v: 0.6 }));
}

function waiting(stamp) {
  const t = (wait.t = wait.fix ?? (stamp - wait.at) / 1000);
  wait.wave = still ? +(t < ROLL) : 1 - smooth((t - 1.3) / 1.5);
  if (wait.wave < 0.004) wait.wave = 0;
  const open_ = still ? +(t >= ROLL) : smooth((t - ROLL + 0.3) / OPENS),
    R = wait.rough,
    S = wait.song,
    since = S ? t - wait.from : 0;
  rings.fill(0);
  if (!R || t < ROLL - 0.3)
    return {
      wait: true,
      place: open_,
      figure: SHEET,
      next: null,
      mix: 0,
      whirl: 1 - open_,
      fold: 0,
      aim: 0,
      tilt: -0.14,
      turn: 0,
      shift: 0,
      cup: 0.25,
      sound: open_,
      energy: 1.5,
      tones: new Float32Array(240),
      inked: 0,
      petals: null,
      paint: 0,
      look: null,
      flat: 0,
    };
  const u = still ? 1.9 : Math.max(0, t - ROLL - 0.5),
    A = dance(R, u % R.length, rings),
    k = Math.floor(u / TRY),
    v = u / TRY - k,
    F = wait.tries[k % wait.tries.length],
    M = move(F, ...A.pulse),
    gone = still ? +!!S : smooth(since / 0.9),
    e = smooth(v / 0.32) * (1 - smooth((v - 0.76) / 0.24)) * (1 - gone);
  const act = {
    wait: true,
    place: open_,
    figure: M.figure,
    next: null,
    mix: 0,
    whirl: 1 - open_,
    fold: 2.05 * e,
    aim: 2.05 * e,
    tilt: mix(-0.14, A.tilt, e),
    turn: M.turn - F.first * TAU,
    shift: 0,
    cup: A.cup,
    sound: open_,
    energy: 1.5,
    tones: A.tones,
    inked: A.inked,
    petals: null,
    paint: 0,
    look: null,
    flat: 2.05 * e,
    wash: true,
    lace: A.lace,
    laceK: (1 - gone) * open_,
  };
  if (!S || since < 0.5) return act;
  const D = dance(S, still ? 6 : since, rings),
    g = still ? 1 : ease((since - 0.5) / FOLDS);
  return Object.assign(act, {
    figure: D.figure,
    fold: D.aim * g,
    aim: D.aim * g,
    flat: REST,
    tilt: mix(act.tilt, D.tilt, g),
    turn: D.turn,
    shift: D.shift,
    cup: mix(act.cup, D.cup, g),
    petals: D.petals,
    paint: smooth(g * 1.4),
    tones: D.tones,
    inked: D.inked,
    look: S.look,
    wash: false,
    lace: D.lace,
    laceK: smooth(g * 1.6),
    id: S.id,
  });
}

// the wave of the marked part, bar by bar, for the drawing
function ownWave() {
  if (!shaped) shape(); // somebody was quicker than the page
  const n = rays(),
    q = form.plan.slice(),
    half = Math.max(0.2, (place.half - 8) / (Math.min(W, H) / 2)),
    high = Math.min(0.46, half * 0.5),
    v = Array.from({ length: n }, (_, i) => {
      const t0 = (a + (len * i) / n) * 20,
        t1 = (a + (len * (i + 1)) / n) * 20;
      let m = 0.02;
      for (let k = Math.floor(t0); k <= t1 && k < mine.env.length; k++) m = Math.max(m, mine.env[k]);
      return m;
    }),
    top = Math.max(...v);
  for (let i = 0; i < n; i++) {
    const x = -half + (2 * half * (i + 0.5)) / n,
      h = 0.02 + (high * v[i]) / top;
    q.set([x, -h, x, h], i * 4);
  }
  flower?.setPlan((plan = q));
}

const later = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
// asked: the part that is to be converted as soon as the converter is free. halted: the visitor has stopped it, only
// the converter does not know it yet. told: what the visitor has already seen, or has let go of. hurry: the code is
// there, and this shows it at once
let asked = null,
  halted = false,
  hurry = null;
const atWork = (c) => c.working && !halted,
  told = { problem: null, piece: null, step: null, since: 0, changing: false },
  folding = (at) => mode === 'fold' && wait.at === at;
// Is this the marked part of an example? Then its code is there in a moment, and whatever is heavy comes after it
const quick = () => {
  const { marked } = converter.getState();
  return !!marked && slips.usual && Math.abs(marked.start - a) < 0.01 && Math.abs(marked.end - a - len) < 0.01;
};
const MOMENT = 1200;
// what has just changed on the page, one can see now. In a hidden page nothing is drawn, so nobody waits for it
const painted = () =>
  Promise.race([new Promise((r) => requestAnimationFrame(() => setTimeout(r))), later(document.hidden ? 0 : MOMENT)]);
$('#convert').addEventListener('click', () => {
  if (!mine) return;
  asked = { start: a, end: a + len };
  const c = player.ready();
  // the code of the part before is being changed: nobody waits for that any more
  if (converter.getState().changing) converter.stop();
  fold();
  begin();
  if (quick()) later(MOMENT).then(() => pen?.load(c));
  else pen?.load(c);
});

function begin() {
  const { working, changing } = converter.getState();
  if (!asked || working || changing) return;
  const part = asked;
  asked = null;
  converter.convert(part, mine.buffer, slips.chosen());
}

// from here on the picture moves by itself, for as long as the work takes
async function fold() {
  stop();
  tidy();
  own = original = true;
  ownWave();
  hurry = null;
  onTheCode();
  const at = performance.now(),
    { piece, problem } = converter.getState();
  Object.assign(wait, { at, t: 0, wave: 1, song: null, rough: null, notes: null, broke: false });
  delete bench.dataset.drawn;
  Object.assign(told, { piece, problem, step: null });
  mark(0);
  $('#whatcode').textContent = mine.name;
  go('fold');
  await later(quick() ? MOMENT : 300);
  if (folding(at))
    try {
      roughly(tonesOf(mine, a, a + len), len);
    } catch (e) {
      console.warn(e);
      wait.rough = null;
    }
}

// the code is being written, or that has just begun once more
function onTheCode() {
  wait.broke = false;
  $('#finish').hidden = true;
  $('#halt').textContent = 'Stop';
}

// the notes are here and the code has failed: the drawing stays, and one may try the rest once more
function broken({ text }) {
  wait.broke = true;
  $('#finish').hidden = false;
  $('#halt').textContent = 'Back';
  $('#await').textContent = $('#said').textContent = text;
  if (seenNow($('#finish'))) quietly($('#finish'));
}
$('#finish').addEventListener('click', () => {
  onTheCode();
  $('#await').textContent = '';
  converter.finish();
});

// The notes are known: the sheet folds into the drawing of this song, as soon as the wave has rolled itself up
async function sketch(piece) {
  const { at } = wait;
  wait.notes = piece;
  await later(at + ROLL * 1000 - performance.now());
  if (folding(at)) foldInto(piece);
}
function foldInto(piece) {
  if (wait.song) return;
  dress(piece);
  wait.song = song(piece.heard, { rounds: lasting(piece.heard) });
  wait.from = (performance.now() - wait.at) / 1000;
  bench.dataset.drawn = piece.id;
}

function mark(i) {
  for (const l of $$('.folds'))
    [...l.children].forEach((x, k) => {
      x.className = k < i ? 'done' : k === i ? 'step' : '';
    });
}

// Everything the converter has to say arrives here: how far it is, what went wrong, and the new piece
function heed() {
  const c = converter.getState(),
    { dataset } = $('main');
  dataset.stage = c.stage;
  dataset.job = c.job;
  dataset.upload = c.sending === null ? '' : c.sending.toFixed(2);
  dataset.restored = +back;
  if (!c.working) halted = false;
  if (returns) setTimeout(comeBack, 55);
  $('#sent').hidden = c.sending === null;
  $('#sent').style.setProperty('--sent', c.sending ?? 0);
  $('#convert').disabled = !c.connected || taking;
  goOnLine(c);
  const cut = !c.connected && performance.now() > 3000;
  if ($('#cut').hidden === cut) {
    $('#cut').hidden = !cut;
    findRoom();
  }
  $('#goes').hidden = c.undo === null && c.redo === null;
  slips.show(c);
  if (own && mine?.piece && c.piece && (mode === 'play' || mode === 'home')) keepUp(c);
  if (mode !== 'fold' || wait.ends === wait.at) return;
  if (c.problem !== told.problem) {
    told.problem = c.problem;
    if (c.problem && c.notes) return broken(c.problem);
    if (c.problem) {
      asked = null;
      stop();
      go('pick');
      return complain(c.problem);
    }
  }
  if (c.piece !== told.piece) {
    told.piece = c.piece;
    if (c.piece) return void unfold(c.piece);
  }
  if (c.notes && c.notes !== wait.notes) sketch(c.notes);
  begin();
  if (wait.broke) return;
  if (!converter.getState().working) {
    // it was stopped, or another song is just being read
    if (!asked && c.file === mine.file) go('pick');
    return;
  }
  if (c.step !== null && c.step !== told.step) {
    told.step = c.step;
    told.since = performance.now();
    mark(c.step);
    if (c.step === 1) setTimeout(heed, 8100);
  }
  const long = c.step === 1 && performance.now() - told.since > 8000,
    say = c.said ?? (long ? 'The first song after a break takes longer' : ''),
    said = say || $('.folds').children[told.step ?? 0].lastChild.textContent.trim();
  if ($('#await').textContent !== say) $('#await').textContent = say;
  if ($('#said').textContent !== said) $('#said').textContent = said;
}

setTimeout(heed, 3100);

// what stands below the marked part; null: nothing
let complaint = null;
function complain(problem) {
  if (problem === complaint) return;
  complaint = problem;
  $('#nothing span').textContent = problem?.text ?? '';
  $('#nothing button').hidden = !problem?.library;
  $('#nothing').hidden = !problem;
  findRoom();
}

// The code is here. Whoever does not want to watch how the sheet folds into the drawing of this song has it at once, and so has everybody when the code was there before the question
async function unfold(piece) {
  const at = (wait.ends = wait.at),
    skip = new Promise((r) => {
      hurry = r;
    }),
    rest = (ms) => Promise.race([later(ms), skip]);
  if (piece.ready) hurry();
  $('#halt').textContent = 'Show the code';
  $('#said').textContent = 'Your code is ready';
  prepare(piece);
  const reads =
    pen &&
    Promise.resolve(piece.ready && painted())
      .then(() => pen.load(player.ready()))
      .then((there) => there && mine?.piece === piece && readCode())
      .then(() => void pen.fetchSounds());
  if (document.hidden) {
    const title = document.title;
    document.title = 'Your code is ready';
    document.addEventListener(
      'visibilitychange',
      () => {
        document.title = title;
      },
      { once: true },
    );
  }
  if (!wait.song) await rest(at + (ROLL + TRY) * 1000 - performance.now());
  if (!folding(at)) return;
  mark(2);
  $('#await').textContent = '';
  foldInto(piece);
  await rest((still ? 900 : FOLDS * 1000 + 1200) - (performance.now() - at - wait.from * 1000));
  if (!folding(at)) return;
  mark(3);
  await Promise.race([reads, rest(900)]);
  if (!folding(at)) return;
  show(true);
  // after a reload the browser wants a tap before the first sound
  if (inTool() && player.context.state === 'running') play();
}

// what the converter made, in the form this page plays and draws: all its songs share one drawing. Its code is the text
// on the sheet, with everything that was typed into it
function prepare(piece) {
  const all = dress(piece);
  if (piece.written) piece.written = { ...piece.written, ...all };
  const { code } = converter.getState();
  if (piece.code !== code) penned = null; // the editor has another text, if it has one of this song at all
  piece.code = code;
  piece.wrong = null;
  mine.piece = piece;
  a = piece.part.start;
  len = piece.part.end - a;
}

// the same for what needs only the notes: the picture is chosen once, and stays when the code comes
function dress(piece) {
  piece.look ??= Object.assign(look(piece.drawn), { id: piece.id });
  const all = { id: piece.id, title: mine.name, by: '', look: piece.look };
  piece.heard = { ...piece.heard, ...all };
  return all;
}

// about five minutes. After that the second half comes again, see endless()
const lasting = (score) => 2 * Math.ceil(150 / ((score.bars * score.beat * 60) / score.bpm));
const endless = (s, t) => {
  const half = s.length / 2;
  return t < s.length ? t : half + ((t - half) % half);
};

// beats a minute, as the code says it now. If it does not say it in a plain number, Strudel has read it
const tempoNow = ({ code, written, drawn }) => tempoOf(code) ?? (written ?? drawn).bpm;

const tellTempo = (piece) => {
  $('#bpm').textContent = Math.round(10 * tempoNow(piece)) / 10;
};

// puts the converted song on the workbench
function bring() {
  const { piece } = mine,
    w = piece.written,
    dance =
      original || !w ? song(piece.heard, { rounds: lasting(piece.heard) }) : song(w, { ...mods, rounds: lasting(w) });
  // the places of the notes in a text that has just changed are not known yet
  piece.text = known(piece)
    ? song(w, { ...mods, rounds: 1 })
    : { id: piece.id, title: mine.name, code: piece.code, spots: [], list: [] };
  const { bars } = w ?? piece.drawn;
  put(dance, piece.text, `${bars} ${bars === 1 ? 'bar' : 'bars'}${piece.ready ? ', converted before' : ''}`);
  tellTempo(piece);
  if (live || coding) sounds(shown, piece.text);
}

let writing = 0;
function writeItself() {
  sheet.classList.remove('fresh');
  void sheet.offsetWidth;
  sheet.classList.add('fresh');
  // it takes 2.6 seconds. Without a graphics chip Chrome may need seconds more before it begins with it: then the code is
  // simply there
  clearTimeout(writing);
  writing = setTimeout(() => sheet.classList.remove('fresh'), 3000);
}

function show(fresh) {
  bring();
  swap = !fresh && bloom > 0.02 && inBloom !== shown.look;
  if (fresh) {
    inBloom = shown.look;
    bloom = 1;
    writeItself();
  }
  go('play');
  ask.begin();
  flower?.setPlan((plan = form.plan));
  starter = $$('[data-play]').find(seenNow) ?? $('[data-play]');
}

// A reload, a phone that threw the page away, or somebody who looked at an example in between: the song is still there
// back: this song came back by itself. returns: the visitor was at work when the page went away, so it goes on there
// without being asked. brings: the song is just being read
let back = false,
  brings = false,
  returns = false;
try {
  returns = (sessionStorage.getItem('restrudel.step') ?? 'home') !== 'home';
} catch {}
const line = $('#goon');
line.addEventListener('click', () => {
  if (taking) return;
  player.ready();
  newest = null;
  returns = false;
  goOn();
});

function goOnLine(c) {
  const it = c.file && called(c.file),
    known = it && mine?.file === c.file;
  line.hidden = !it || mode !== 'home';
  line.lastElementChild.textContent =
    brings || returns
      ? `Bringing back ${it}`
      : taking
        ? `Reading ${called(newest)}`
        : atWork(c)
          ? `${it} is being converted`
          : c.piece && c.piece !== told.piece
            ? `${it} is ready`
            : `Go on with ${it}`;
  $('#back').textContent =
    known && atWork(c) ? 'Back to the conversion' : known && c.piece ? 'Back to the code' : 'Back';
}

$('#back').addEventListener('click', () => {
  const c = converter.getState();
  if (mine?.file === c.file && (atWork(c) || c.piece)) goOn();
  else home();
});

// the song comes from this device, its conversion from the server: both must be there first
function comeBack() {
  const c = converter.getState();
  if (!returns || !c.file || !c.connected || c.stage === 'restoring') return;
  returns = false;
  goOn();
}

async function goOn() {
  const f = converter.getState().file;
  if (!f || brings) return;
  stop();
  if (mine?.file !== f) {
    // no loudspeaker is needed to read a file, so this works before the first tap
    brings = true;
    heed();
    let buffer = null;
    try {
      const c = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 1, 44100);
      buffer = await c.decodeAudioData(await f.arrayBuffer());
    } catch (e) {
      console.warn(e);
    }
    brings = false;
    if (converter.getState().file !== f) return heed();
    if (!buffer) {
      converter.forget();
      return oops();
    }
    mine = { name: called(f), file: f, buffer, length: buffer.duration };
    mine.env = envelope(mine);
    $('#song').textContent = mine.name;
    offers();
    view = 0;
    broke = null;
    markPart(best());
    back = true;
  }
  const c = converter.getState();
  if (!inTool()) jump(0);
  if (c.part) markPart(c.part);
  if (atWork(c)) return fold();
  if (!c.piece) {
    go('pick');
    if (c.problem) complain(c.problem);
    return;
  }
  tidy();
  own = true;
  // whoever has changed the code wants to hear that, and not the recording
  original = c.undo === null;
  if (mine.piece !== c.piece || c.piece.code !== c.code) prepare(c.piece);
  told.piece = c.piece;
  show(false);
  if (pen && !known(c.piece) && (await pen.load(player.ready())) && mine?.piece === c.piece) await readCode();
}

$('#forget').addEventListener('click', async () => {
  const here = own || mode === 'pick' || mode === 'fold';
  asked = newest = null;
  taking = false;
  const gone = converter.forget(true);
  if (here) {
    stop();
    tidy();
    if (mode !== 'home') home();
    leaf = handmade('elise');
    edit();
  }
  mine = null;
  heed();
  await gone;
  $('#forgotten').hidden = false;
});
$('#again').addEventListener('click', () => {
  stop();
  go('pick');
});
// 3. the code. On a wide sheet it stands in Strudel's own editor, so one can type in it right there. On a small one
// it stands there as text, and the editor opens in the big window
const roomy = matchMedia('(min-width: 1000px) and (min-height: 560px)'),
  sheet = $('.sheet'),
  fault = $('#fault'),
  loads = $('#loads');
// penned: whose code the editor holds. coding: the editor plays, or is about to; sings: one can hear it
let penned = null,
  coding = 0,
  sings = false,
  codings = 0,
  readings = 0,
  edits = 0,
  led = null;

function stand() {
  const typed = own && !!mine.piece && !!pen?.ready() && roomy.matches && !rack.open;
  if (typed !== sheet.classList.contains('typed')) {
    sheet.classList.toggle('typed', typed);
    // what was marked in the plain text is not marked in the editor
    chosen = null;
    pencil.clear();
    ask.show();
  }
  if (!typed) return;
  if (penned !== mine.piece) {
    penned = mine.piece;
    pen.write(penned.code);
  }
  pen.standIn(sheet);
}

roomy.addEventListener?.('change', () => {
  if (own) stand();
});
sheet.addEventListener('animationend', (e) => {
  if (e.target === sheet) sheet.classList.remove('fresh');
});
const rack = pen
  ? createRack(pen, {
      audio: () => player.ready(),
      now: () =>
        own && mine.piece ? { title: mine.name, code: mine.piece.code } : { title: shown.title, code: pre.textContent },
      opens() {
        stop();
        news.clear();
        penned = own ? mine.piece : null;
        pen.hold(own && converter.getState().changing);
      },
      // the line for words stands at the foot of the window then
      stands(box, foot) {
        box.classList.toggle('asks', own);
        if (own) ask.standIn(box, foot);
      },
      closed(there) {
        news.clear();
        ask.standIn(null);
        if (!own || !mine.piece || !there) return;
        if (!known(mine.piece)) readCode();
        stand();
      },
    })
  : { open: false, show() {} };

function blame() {
  const wrong = own && mine.piece?.wrong;
  fault.hidden = !wrong;
  fault.textContent = wrong || '';
}

// Asks Strudel which notes the code plays as it stands in the editor. What is wrong with it is said only after a
// while: somebody may still be typing
async function readCode(patience = 0) {
  const { piece } = mine,
    n = ++readings,
    late = () => n !== readings || mine?.piece !== piece;
  if (penned !== piece) {
    penned = piece;
    pen.write(piece.code);
  }
  const got = await pen.read(),
    notes = got.fault ? null : readNotes(got.pattern, got.code, got.cps);
  if (late()) return;
  if (!notes) {
    await later(patience);
    if (late()) return;
  }
  piece.wrong = pen.trouble(got) ?? (notes ? null : 'This code plays nothing.');
  if (notes) piece.written = { ...notes, id: piece.id, title: mine.name, by: '', look: piece.look };
  if (onSheet(piece)) {
    if (notes) bring();
    else blame();
  }
}

// Are these notes those of the code as it stands there now?
const known = ({ written, code }) => written?.code === code,
  onSheet = (piece) => own && mine?.piece === piece && (mode === 'play' || mode === 'home');

// Reads the code that has just changed. False: Strudel is not to be had, or somebody has gone on in the meantime
async function readAgain(piece) {
  if (!pen || !(await pen.load(player.ready())) || mine?.piece !== piece) return false;
  await readCode();
  return onSheet(piece);
}

// Strudel's editor starts and stops with keys of its own, and one can type in it
pen?.listen(() => {
  rack.show();
  if (!own || !mine?.piece || penned !== mine.piece) return;
  if (pen.codeNow() !== mine.piece.code) typed(pen.codeNow());
  if (rack.open) return;
  const runs = pen.playing();
  if (runs && !coding) {
    stop();
    ending = last = null;
    original = false;
    coding = ++codings;
    sings = true;
    begun = inTool() ? 0 : sPos;
    bring();
    sounds(shown, mine.piece.text);
  } else if (!runs && sings) stop();
});

// Somebody types. The text is kept at once, so that nothing takes it away, and read when nobody has typed for a moment
function typed(code) {
  const { piece } = mine,
    n = ++edits;
  piece.code = code;
  news.clear();
  ask.say(null);
  converter.type(code);
  if (rack.open) return; // that window reads by itself
  later(700).then(() => {
    if (n === edits && mine?.piece === piece) readCode(900);
  });
}

// ---------------------------------------------------------------- the code is changed: in words, by another tempo,
// or by a step back
// What lies on the sheet, the converter says: heed() asks after every news
function keepUp(c) {
  const { piece } = mine;
  if (c.piece.job !== piece.job) return; // another part is ready, and waits until somebody goes there
  if (c.piece !== piece) anew(c.piece);
  // What a wish has done to the notes is said once. A step back and forth says only which lines are different
  else if (c.code !== piece.code) lay(c.code, told.changing ? c.details?.notes : null);
  told.changing = c.changing;
  for (const id of ['slower', 'faster']) $(`#${id}`).disabled = c.changing;
  pen?.hold(c.changing);
  pre.classList.toggle('held', c.changing);
  ask.show(c);
}

// Another text lies on the sheet. What is different in it gets a stroke of the highlighter, and is heard a moment
// later; the music goes on. notes: what the server says about them, a sentence
async function lay(code, notes) {
  const { piece } = mine,
    what = changesIn(piece.code, code);
  piece.code = code;
  edits++;
  unmark();
  if (penned === piece) pen.swap(code);
  if (!pen) piece.written = retimed(piece.written, code);
  bring();
  ask.say([inWords(what), notes].filter(Boolean).join(' '));
  point(what);
  await sound(piece);
}

// The code sounds as it stands there now, and not the recording any more
async function sound(piece) {
  if (!pen) return hears(false);
  if (!(await readAgain(piece))) return;
  await pen.fetchSounds();
  if (onSheet(piece) && original) hears(false);
}

// The same part on another beat is on another grid: its picture is another one, and its code begins anew
async function anew(piece) {
  const at = busy() && mode === 'play' ? Math.max(0, now() % shown.round) : null;
  if (at !== null) {
    stop();
    ending = last = null;
  }
  prepare(piece);
  told.piece = piece;
  original = false;
  if (mode === 'play') show(false);
  else bring();
  ask.say(`Written again, at ${Math.round(tempoNow(piece))} beats a minute.`);
  writeItself();
  await readAgain(piece);
  if (at !== null && mode === 'play' && own && mine?.piece === piece && !busy()) play(at);
}

// Another tempo needs nobody else: one number in the code is different. While somebody keeps the button pressed only
// that number runs along, and the rest follows a moment later
let paces = 0;
createSpeed((by) => {
  const { piece } = mine,
    n = ++paces,
    code = atTempo(piece.code, stepFrom(tempoNow(piece), by));
  if (code === piece.code || converter.getState().changing) return;
  if (known(piece)) piece.written = retimed(piece.written, code);
  piece.code = code;
  if (penned === piece) pen.swap(code);
  const cycles = cyclesOf(code);
  if (sings && cycles) pen.pace(cycles);
  tellTempo(piece);
  news.clear();
  ask.say(null);
  converter.type(code);
  later(240).then(() => {
    if (n !== paces || !onSheet(piece)) return;
    bring();
    sound(piece);
  });
});

// where one sees the code: in the editor, or as text
const penHere = () => !!pen && (sheet.classList.contains('typed') || (rack.open && penned === mine?.piece));

async function point({ marks, most }) {
  news.clear();
  if (most) return writeItself();
  if (!marks.length) return;
  if (penHere()) {
    const { code } = mine.piece;
    pen.reveal(marks[0][0], still, true);
    await painted();
    const places = marks.map(([from, to]) => pen.rangeOf({ from, to })).filter(Boolean);
    if (penHere() && mine?.piece?.code === code) news.draw(pen.scrolls(), places, still);
    return;
  }
  const places = marks.map(([from, to]) => rangeIn(pre, from, to)),
    top = news.draw(pre, places, still);
  byHand = performance.now();
  rollTo = null;
  if (top !== null && (top < pre.scrollTop + 8 || top > pre.scrollTop + pre.clientHeight - 34))
    pre.scrollTop = top - pre.clientHeight * 0.36;
}

// a piece of the text in this box
function rangeIn(box, from, to) {
  const range = document.createRange(),
    texts = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  let at = 0,
    open = false;
  for (let node = texts.nextNode(); node; at += node.length, node = texts.nextNode()) {
    if (!open && from < at + node.length) {
      range.setStart(node, from - at);
      open = true;
    }
    if (open && to <= at + node.length) {
      range.setEnd(node, to - at);
      break;
    }
  }
  return range;
}

// ---------------------------------------------------------------- a piece of the code that somebody has marked
// The editor keeps its mark. In the plain text the browser forgets it as soon as somebody taps into a field: so it is
// remembered here, until the next tap into the text
const marked = () => (!own || !mine?.piece ? null : penHere() ? pen.chosen() : chosen);

function unmark() {
  chosen = null;
  pencil.clear();
  if (penHere()) pen.unmark();
  else if (pre.contains(getSelection().anchorNode)) getSelection().removeAllRanges();
}

document.addEventListener('selectionchange', () => {
  if (!own || !mine?.piece || penHere()) return;
  const s = getSelection();
  if (!s.isCollapsed && pre.contains(s.anchorNode) && pre.contains(s.focusNode)) {
    const range = s.getRangeAt(0),
      before = document.createRange();
    before.setStart(pre, 0);
    before.setEnd(range.startContainer, range.startOffset);
    const from = before.toString().length,
      text = range.toString();
    chosen = text.trim() ? { from, to: from + text.length } : null;
    pencil.clear();
  } else if (chosen && !pencil.shown) pencil.draw(pre, [rangeIn(pre, chosen.from, chosen.to)], still);
  else return;
  ask.show();
});
pre.addEventListener('click', () => {
  if (!chosen || !getSelection().isCollapsed) return;
  unmark();
  ask.show();
});
pen?.listenToMarks(() => {
  if (own && mine?.piece) ask.show();
});

const slips = createSlips(converter, {
  song: () => (own && mine?.piece) || null,
  code: () => mine?.piece?.code ?? '',
  heard: () => mine && ear.how(mine.name),
});
const ask = createAsk(converter, { chosen: marked, unmark, typing: penHere });
// its rows come and go, and the drawing has the room that is left
new ResizeObserver(() => {
  findRoom();
  dirty = 3;
}).observe(ask.form);
// the code of an example, or of the sketch without a server: a small change is heard at once, at the same place in
// the music
$$('[data-mod]').forEach((b) =>
  b.addEventListener('click', () => {
    if (!own && !leaf.score) return;
    const beat = player.piece ? player.time / player.piece.sec : 0;
    mods[b.dataset.mod] = !mods[b.dataset.mod];
    original = false;
    if (own) bring();
    else edit();
    go('play');
    starter = $$('[data-play]').find(seenNow);
    stop();
    ending = last = null;
    start(shown, { from: Math.max(0, beat) * shown.sec });
    const box = $('#code'),
      all = $$('mark', box),
      it =
        b.dataset.mod === 'fast'
          ? all[0]
          : b.dataset.mod === 'back'
            ? all.at(-1)
            : all.find((m) => m.textContent.includes('saw'));
    if (mods[b.dataset.mod] && it)
      box.scrollTo({ top: it.offsetTop - box.offsetTop - box.clientHeight / 2, behavior: still ? 'auto' : 'smooth' });
  }),
);

async function copy(text) {
  // not allowed everywhere, for example not on a page without https
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {}
  const box = document.createElement('textarea');
  box.value = text;
  box.style.cssText = 'position:fixed;top:0;opacity:0';
  document.body.append(box);
  box.select();
  let done = false;
  try {
    done = document.execCommand('copy');
  } catch {}
  box.remove();
  return done;
}

$$('.copy').forEach((b) =>
  b.addEventListener('click', async () => {
    const done = await copy(own && pen && mine.piece ? mine.piece.code : pre.textContent);
    if (!done) getSelection().selectAllChildren(pre);
    quietly(b);
    b.textContent = done ? 'Copied' : 'Selected, now copy it';
    setTimeout(() => {
      b.textContent = 'Copy code';
    }, 1597);
  }),
);

// what follows the music: the notes in the text, and the text itself, so that the melody can be seen
function track(t) {
  if (!own) return void follow(shown, t);
  const { text } = mine.piece,
    beats = live ? beatOf(mine.piece, t % shown.round) : null, // of the code, while the recording plays
    lead = follow(text, beats === null ? t % text.round : beats * text.sec);
  if (!sheet.classList.contains('typed')) return;
  if (live) pen.light(beats < 0 ? null : beats / 4);
  if (lead && lead !== led) {
    led = lead;
    if (!marked()) pen.reveal(text.spots[2 * Math.min(...lead.spots)], still);
  }
}

const cycle = () => {
  const { written: w, drawn } = mine.piece;
  return 240 / (w ?? drawn).bpm;
}; // seconds

// the drawing makes room for the next music, or stays when it is the same song
function clear() {
  const same = bloom > 0.5 && shown.look === inBloom;
  stop();
  if (same) ending = null;
  else if (bloom > 0.02) swap = true;
  begun = inTool() ? 0 : sPos;
  led = null;
}

// the code itself, played by Strudel
async function startCode(at = 0) {
  const { piece } = mine,
    c = player.ready();
  clear();
  const n = (coding = ++codings),
    gone = () => coding !== n;
  sounds(shown, piece.text);
  loads.hidden = false;
  if (!(await pen.load(c))) {
    if (gone()) return;
    stop();
    piece.wrong = 'Strudel could not be loaded, so the code cannot be played here. Copy it: strudel.cc plays it.';
    return blame();
  }
  if (gone()) return;
  if (penned !== piece || !known(piece)) await readCode();
  if (gone()) return;
  stand();
  await pen.fetchSounds();
  if (gone()) return;
  const wrong = await pen.play(at / cycle());
  if (gone()) {
    if (!coding) pen.stop();
    return;
  }
  loads.hidden = true;
  if (!wrong) {
    sings = true;
    return;
  }
  stop();
  piece.wrong = wrong;
  blame();
}

function stopCode() {
  if (!coding) return;
  coding = 0;
  sings = false;
  loads.hidden = true;
  pen.stop();
}

const codeTime = () => (pen.position() ?? 0) * cycle();

function codeDance() {
  const t = codeTime(),
    act = dance(shown, endless(shown, t), rings);
  track(t);
  return act;
}

// a recording of one's own: while a part is marked the sheet follows the sound itself; afterwards the drawing follows
// the notes that were heard, and the recording plays
let liveAt = 0;

function startLive(at = 0) {
  const c = player.ready(),
    g = c.createGain(),
    done = mode === 'play',
    one = done ? shown.round : len,
    begin = done ? mine.piece.part.start : a;
  if (done) clear();
  source = c.createBufferSource();
  source.buffer = mine.buffer;
  source.loop = true;
  source.loopStart = begin;
  source.loopEnd = Math.min(mine.length, begin + one);
  analyser ||= Object.assign(c.createAnalyser(), { fftSize: 4096, smoothingTimeConstant: 0.55 });
  bins ||= new Float32Array(analyser.frequencyBinCount);
  g.gain.value = 0.6;
  source.connect(analyser);
  source.connect(g).connect(c.destination);
  const t = c.currentTime + 0.06;
  source.start(t, begin + (at % one));
  live = t || 0.001;
  liveAt = at;
  liveK = 0;
  liveT = 0;
  liveE = 0;
  if (done) sounds(shown, mine.piece.text);
  barText.textContent = mine.name;
  showBar();
}

function stopLive() {
  if (source) {
    try {
      source.stop();
    } catch {}
    source.disconnect();
    source = null;
    pen?.light(null);
  }
  live = null;
}

const liveTime = () => {
  const c = player.context;
  return c.currentTime - live + liveAt - Math.min(0.25, c.outputLatency || c.baseLatency || 0);
};

function liveNow() {
  if (mode !== 'play') return hearLive();
  const t = liveTime(),
    act = dance(shown, endless(shown, t), rings);
  if (t >= 0) track(t);
  return act;
}

const heard = new Float32Array(256),
  DEEP = [2, 2.6, 2, 1.5],
  TILT = [0, -0.5, -0.9, -0.5];

// ears: what listens, and since when: to the recording, or to the microphone
function hearLive(ears = { analyser, from: live }) {
  const c = ears.analyser.context,
    t = Math.max(0, c.currentTime - ears.from);
  bins ||= new Float32Array(ears.analyser.frequencyBinCount);
  ears.analyser.getFloatFrequencyData(bins);
  if (t < liveT) liveK = liveT = liveE = 0; // another one has begun
  const hz = c.sampleRate / ears.analyser.fftSize;
  let e = 0;
  for (let i = 0; i < 256; i++) {
    const r = i / 255,
      midi = mix(88, 36, clamp((r - 0.16) / 0.77)),
      k = (440 * 2 ** ((midi - 69) / 12)) / hz,
      j = Math.floor(k),
      db = mix(Math.max(-200, bins[j]), Math.max(-200, bins[j + 1]), k - j);
    heard[i] = r < 0.14 || r > 0.95 ? 0 : clamp((db + 78) / 50) ** 2;
    e += heard[i];
  }
  for (let i = 0; i < 256; i++) {
    const m = (heard[Math.max(0, i - 5)] + heard[Math.min(255, i + 5)]) / 2;
    rings[i * 4] = 5 * Math.max(0, heard[i] - 0.82 * m);
    rings[i * 4 + 1] = still ? 0 : 0.012 * heard[i] * Math.sin(i * 0.25 - t * 7);
  }
  e /= 40;
  if ((e > liveE * 1.5 && t - liveT > 2) || t - liveT > 3.4) {
    liveK++;
    liveT = t;
  }
  liveE = mix(liveE, e, 0.05);
  const u = ease((t - liveT) / 1.6),
    q = (l, i) => l[((i % 4) + 4) % 4],
    rise = smooth(t / 1.6),
    M = move(SHEET, t / 2.4, clamp(e), clamp(e * 1.5), 0.8);
  return {
    figure: M.figure,
    next: null,
    mix: 0,
    shift: 0,
    whirl: 1,
    fold: rise * (liveK ? mix(q(DEEP, liveK - 1), q(DEEP, liveK), u) : 2),
    tilt: liveK ? mix(q(TILT, liveK - 1), q(TILT, liveK), u) : 0,
    turn: 0,
    cup: 0.5,
    sound: rise,
    energy: e * 3,
  };
}

$$('a[href^="#"]').forEach((l) =>
  l.addEventListener('click', (e) => {
    e.preventDefault();
    const to = $(l.getAttribute('href'));
    goTo(scenes.indexOf(to), true);
  }),
);
if (converter.about) $('#about').textContent = converter.about;
history.scrollRestoration = 'manual';
leaf = handmade('elise');
edit();
resize(true);
converter.subscribe(heed);
converter.open();
heed();
{
  const id = pieceIn(location.search);
  if (id !== null) fetchLeaf(id, { enter: false });
  else
    try {
      if (history.state) history.replaceState(null, '');
    } catch {}
  root.classList.remove('opens');
}
finder.begin();
words(position());
// Every button works from here on. What is to be seen is made only now, and in pieces: between two of them the browser
// can answer a finger
(async () => {
  await later(0);
  await makeLight();
  await later(0);
  if (!shaped) shape();
  await later(0);
  requestAnimationFrame((t) => {
    prev = t;
    frame(t);
  });
})();
// for my own test pictures
window.sketch = {
  tonesOf,
  roughly,
  hand,
  wait,
  tour,
  player,
  song,
  dance,
  golden,
  kept,
  choose: (id) => fetchLeaf(id, { plays: true }),
  go,
  home,
  jump,
  names,
  openSong,
  take,
  SONGS,
  // the waiting animation at second t; score: the song that is found, from second `from`
  async fold(t, found) {
    if (mode !== 'fold') {
      const b = await player.record(song('elise', { rounds: 1 }));
      mine = { name: 'test', buffer: b, length: b.duration };
      mine.env = envelope(mine);
      a = 0;
      len = 8;
      stop();
      own = true;
      ownWave();
      roughly(tonesOf(mine, a, a + len), len);
      go('fold');
      foldK = 1;
    }
    wait.song = found ? song('elise', { rounds: 13 }) : null;
    wait.from = found ?? 0;
    wait.fix = t;
    dirty = 3;
    const k = t < ROLL ? 0 : found && t > found ? 2 : 1;
    for (const l of $$('.folds'))
      [...l.children].forEach((x, i) => {
        x.className = i < k ? 'done' : i === k ? 'step' : '';
      });
  },
  set time(t) {
    time = t;
  },
  set full(x) {
    full = x;
  },
  set bloom(x) {
    bloom = x;
  },
  get birth() {
    return birth;
  },
  get marks() {
    return marks;
  },
  get mode() {
    return mode;
  },
  get bloom() {
    return bloom;
  },
  get place() {
    return { ...place, topNow };
  },
  get flower() {
    return flower;
  },
  get level() {
    return level;
  },
  get stage() {
    return stage;
  },
  get rings() {
    return ringK;
  },
  get at() {
    return at;
  },
  get shown() {
    return shown;
  },
  get busy() {
    return busy();
  },
  get now() {
    return now() % shown.round;
  },
  goTo: (s) => scrollTo(0, s ? yOf(s) : 0),
  fix(n) {
    level = n;
    speed.done = 'fixed';
  },
};
