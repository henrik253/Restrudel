// scribble.js: what a hand draws on the sheet beside the drawings: the border, an axis, a few construction lines. No
// numbers and no words.
import { FLAT } from './shapes.js';
import { PHI } from './music.js';
import { WET, BLUE } from './marks.js';
const thin = { ink: BLUE, w: 1, shake: 0.4 };

// The whirlpool is tilted so far that its rim looks 1.618 times as wide as high. Measured in halves of its size: half
// width, upper and lower edge of the rim, tip of the funnel.
export function bowl(deep) {
  const point = (r0, th, tilt) => {
    const R = (1.102 * r0) / FLAT,
      y = R * Math.sin(th),
      z = deep * (0.5 - 0.42 / (0.22 + 1.5 * r0)),
      Z = y * Math.sin(tilt) + z * Math.cos(tilt),
      k = 3.2 / (3.2 - Z);
    return [R * Math.cos(th) * k, (y * Math.cos(tilt) - z * Math.sin(tilt)) * k];
  };
  const rim = (tilt) => {
    let half = 0,
      top = -9,
      low = 9;
    for (let k = 0; k < 180; k++) {
      const [x, y] = point(0.95, (k / 90) * Math.PI, tilt);
      half = Math.max(half, x);
      top = Math.max(top, y);
      low = Math.min(low, y);
    }
    return { tilt, half, top, low, tip: point(0.03, 0, tilt)[1] };
  };
  let a = -1.2,
    b = -0.3;
  for (let i = 0; i < 24; i++) {
    const m = (a + b) / 2,
      r = rim(m);
    if ((2 * r.half) / (r.top - r.low) > PHI) a = m;
    else b = m;
  }
  return rim((a + b) / 2);
}

// m: marks, U: half of the shorter side in pixels, W, H: the screen, edge: width of the board, whirl: size of the
// whirlpool and its bowl
export function scribbles({ m, U, W, H, edge, tall, low, whirl }) {
  const X = W / 2 - edge,
    Y = H / 2 - edge;
  // The border of a technical drawing, with marks in the middle of every side. Top, bottom and sides are groups of their
  // own, because a sheet can be longer than the screen (page.js). What runs on beyond the paper is not to be seen
  const d = tall ? 8 : 13,
    x = X - d,
    y = Y - d,
    o = { w: 1, grey: 0.75, shake: 0.7, beside: true },
    dark = { ...o, w: 1.6, grey: 1 },
    k = tall ? 4 : 8;
  m.group('head', (p) => {
    p.line(-x - k, -y, x + k, -y + 0.6, o);
    p.line(0, -y - 4, 0, -y + 6, dark);
  });
  m.group('foot', (p) => {
    p.line(-x - k * 0.6, y, x + k * 0.7, y - 0.5, o);
    p.line(0, y - 6, 0, y + 4, dark);
  });
  m.group('sides', (p) => {
    const far = y + 377;
    p.line(-x, -far, -x + 0.5, far, o);
    p.line(x, -far, x - 0.4, far, o);
    p.line(-x - 4, 0, -x + 6, 0, dark);
    p.line(x - 6, 0, x + 4, 0, dark);
  });
  const R = whirl.size * U;
  m.group('whirl', (p) => {
    const a = whirl.bowl.half * R,
      top = -whirl.bowl.top * R,
      base = -whirl.bowl.low * R,
      far = tall ? 8 : 13;
    p.axis(0, top - (tall ? 8 : 13), 0, -R * whirl.bowl.tip + 8, { ink: WET, grey: 0.55 });
    // an older rim, a little too low, rubbed out but not quite gone, and crumbs of the eraser
    p.arc(R * 0.02, (top + base) / 2 + R * 0.055, a * 0.985, -0.35, 3.75, {
      ry: ((base - top) / 2) * 1.02,
      grey: 0.34,
      w: 1,
      beside: true,
    });
    p.arc(R * 0.02, (top + base) / 2 + R * 0.062, a * 0.99, 0.25, 1.5, {
      ry: ((base - top) / 2) * 1.03,
      grey: 0.26,
      w: 1,
      beside: true,
    });
    for (const [x, y, l, v] of [
      [0.31, 1.24, 6, 0.4],
      [0.4, 1.13, 4, 1.9],
      [0.45, 1.3, 7, -0.6],
      [0.22, 1.33, 4, 2.4],
      [0.36, 1.36, 5, 0.9],
    ]) {
      const q = a * x,
        z = (top + base) / 2 + ((base - top) / 2) * y;
      p.line(q, z, q + l * Math.cos(v), z + l * Math.sin(v), {
        w: 2,
        grey: 0.7,
        shake: 0.3,
        beside: true,
        short: true,
      });
    }
    // the rectangle that holds the rim, drawn with lines that run on beyond the corners
    p.line(-a - far, top, a + far, top, thin);
    p.line(-a, top - far, -a, base + far, thin);
    p.line(a, top - far, a, base + far, thin);
    p.line(-a - far, base, a + far, base, thin);
    if (!low) {
      p.line(-a - far * 0.7, (top + base) / 2, -a + far * 0.7, (top + base) / 2, thin);
      p.line(a - far * 0.7, (top + base) / 2, a + far * 0.7, (top + base) / 2, thin);
    }
  });
  m.groups.whirl.made = whirl.size;
}
