// marks.js: what the hand adds to the drawing: notes and letters, axes and measures, tries and crossings-out. A group
// is written in pixels from its own middle (x to the right, y down), stroke after stroke in the order in which a hand
// would do it. The renderer gets all strokes once, as a texture; how far a group is written is one number between 0
// and 1.
import { MARKS } from './rose.js';
import { letter } from './letters.js';
import { clamp, mix } from './music.js';
const TAU = Math.PI * 2,
  P = MARKS.points;
export const LEAD = 0,
  INK = 1,
  WET = 2,
  BLUE = 3;

export function createMarks(unit) {
  const data = new Float32Array(P * MARKS.max * 4),
    groups = {};
  let row = 0;
  function group(name, paint) {
    const list = [];
    let now = 0,
      dice = 7;
    const rnd = () => (
      (dice = (Math.imul(dice ^ (dice >>> 15), 2246822519) + 2654435769) | 0),
      ((dice ^ (dice >>> 13)) >>> 0) / 4294967296
    );
    const stroke = (xy, o = {}) => {
      const n = xy.length / 2;
      let len = 0;
      for (let i = 1; i < n; i++) len += Math.hypot(xy[2 * i] - xy[2 * i - 2], xy[2 * i + 1] - xy[2 * i - 1]);
      const dur = Math.max(3, len) * (o.slow ?? 1),
        at = o.at ?? now;
      list.push({ xy, n, len, at, dur, ...o });
      if (o.at === undefined) now = at + (o.beside ? 0 : dur + Math.min(21, 3 + 0.12 * len));
      return at;
    };
    const p = {
      rnd,
      stroke,
      get now() {
        return now;
      },
      wait(d) {
        now += d;
      },
      line: (x0, y0, x1, y1, o) => stroke([x0, y0, mix(x0, x1, 0.5), mix(y0, y1, 0.5), x1, y1], o),
      arc: (x, y, r, a, b, o = {}) => {
        const n = Math.max(6, Math.ceil((Math.abs(b - a) / TAU) * 55)),
          l = [];
        for (let i = 0; i <= n; i++) {
          const w = mix(a, b, i / n);
          l.push(x + r * Math.cos(w), y + (o.ry ?? r) * Math.sin(w));
        }
        return stroke(l, o);
      },
      // a ring drawn by hand does not end where it began
      ring: (x, y, r, o = {}) => {
        const a = -2.2 + rnd() * 0.8,
          n = 40,
          l = [],
          ry = o.ry ?? r * 0.94;
        for (let i = 0; i <= n; i++) {
          const f = i / n,
            w = a + f * TAU * 1.09,
            k = 1 + 0.1 * (f - 0.5);
          l.push(x + r * k * Math.cos(w), y + ry * k * Math.sin(w));
        }
        return stroke(l, { shake: 1.4, ...o });
      },
      cross: (x, y, r, o) => {
        p.line(x - r, y - r * 0.9, x + r * 0.92, y + r, o);
        p.line(x + r, y - r, x - r * 0.94, y + r * 0.92, o);
      },
      text: (text, x, y, size, o = {}) => {
        const s = letter(text, x, y, size, o);
        for (const a of s) stroke(a, { shake: 0.5, w: Math.max(1, size * 0.105), short: true, ...o });
        return s.width;
      },
      width: (text, size) => letter(text, 0, 0, size).width,
      // the head of a note, filled with a few loops of the pen
      head: (x, y, g, o) => {
        const l = [],
          c = Math.cos(-0.36),
          s = Math.sin(-0.36);
        for (let i = 0; i <= 47; i++) {
          const f = i / 47,
            w = f * TAU * 2.75 + 2.6,
            k = f < 0.42 ? 1 : 1 - (0.8 * (f - 0.42)) / 0.58,
            a = g * 0.5 * k * Math.cos(w),
            b = g * 0.315 * k * Math.sin(w);
          l.push(x + a * c - b * s, y + a * s + b * c);
        }
        return stroke(l, { w: g * 0.27, shake: 0.4, slow: 0.4, even: true, ...o });
      },
      // a line with an arrow at one end or both, for measures
      arrow: (x0, y0, x1, y1, o = {}) => {
        const w = Math.atan2(y1 - y0, x1 - x0),
          k = o.tip ?? 7,
          tip = (x, y, v) => {
            p.line(x - k * Math.cos(v - 0.34), y - k * Math.sin(v - 0.34), x, y, o);
            p.line(x - k * Math.cos(v + 0.34), y - k * Math.sin(v + 0.34), x, y, o);
          };
        p.line(x0, y0, x1, y1, o);
        tip(x1, y1, w);
        if (o.both) tip(x0, y0, w + Math.PI);
      },
      // the axis of symmetry in a technical drawing: long, short, long
      axis: (x0, y0, x1, y1, o = {}) => {
        const L = Math.hypot(x1 - x0, y1 - y0),
          long = o.long ?? 34,
          gap = 5,
          dot = 5;
        let a = 0,
          k = 0;
        while (a < L - 1) {
          const b = Math.min(L, a + (k % 2 ? dot : long)),
            f = a / L,
            g = b / L;
          p.line(mix(x0, x1, f), mix(y0, y1, f), mix(x0, x1, g), mix(y0, y1, g), { ink: BLUE, w: 1, shake: 0.3, ...o });
          a = b + gap;
          k++;
        }
      },
    };
    paint(p);
    const all = Math.max(1, ...list.map((s) => s.at + s.dur)),
      first = row;
    for (const s of list) {
      if (row >= MARKS.max) {
        console.warn('too many marks', name);
        break;
      }
      const { xy, n } = s,
        at = [0];
      for (let i = 1; i < n; i++)
        at.push(at[i - 1] + Math.hypot(xy[2 * i] - xy[2 * i - 2], xy[2 * i + 1] - xy[2 * i - 1]));
      const L = at[n - 1] || 1,
        ink = s.ink ?? LEAD,
        meta = [
          s.at / all,
          Math.max(0.0005, s.dur / all),
          s.w ?? 1.2,
          ink,
          s.shake ?? 0.8,
          s.grey ?? 1,
          clamp(L / 400),
        ];
      for (let i = 0, j = 0; i < P; i++) {
        const d = (i / (P - 1)) * L;
        while (j < n - 2 && at[j + 1] < d) j++;
        const f = clamp((d - at[j]) / (at[j + 1] - at[j] || 1)),
          x = mix(xy[2 * j], xy[2 * j + 2], f),
          y = mix(xy[2 * j + 1], xy[2 * j + 3], f),
          e = i / (P - 1),
          press = s.even || s.short ? 1 : mix(0.55, 1, clamp(e / 0.06)) * mix(0.35, 1, clamp((1 - e) / 0.1));
        data.set([x / (unit / 2), -y / (unit / 2), press, meta[i] ?? 0], (row * P + i) * 4);
      }
      row++;
    }
    groups[name] = { first, count: row - first };
  }
  return {
    data,
    groups,
    group,
    measure: (text, size) => letter(text, 0, 0, size).width,
    get used() {
      return row;
    },
  };
}
