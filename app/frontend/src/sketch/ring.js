// ring.js: what the page hears, drawn with the pencil: a ring that closes once round, and on it the wave of the sound, one
// stroke for every moment. A canvas of its own above the sheet, so it goes on where the large drawing holds still or is
// slow: it is the clock by which somebody knows how long the microphone is still open.
// The processor draws it (willReadFrequently): where the graphics chip is missing or has no time, the other way took so long
// that the page came too late to close the microphone.
const TAU = Math.PI * 2,
  INK = '20, 32, 58',
  OUT = 0.24, // so far a loud moment goes beyond the ring, and
  IN = 0.3, // inside it, in radii
  MOST = 190,
  clip = (x) => Math.min(1, Math.max(0, x));
// between -0.5 and 0.5, for one stroke always the same: a hand is never quite exact
const hand = (i, k) => {
  const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
  return x - Math.floor(x) - 0.5;
};
// how high the wave is for this loudness. A phone hands over little, so the scale begins low
const high = (level) => clip((20 * Math.log10(level + 1e-6) + 62) / 50);

/** whole: so many moments are once round */
export function createRing(canvas, whole) {
  let levels = [],
    radius = 0;

  function draw() {
    const sharp = Math.min(2, devicePixelRatio || 1),
      { clientWidth: w, clientHeight: h } = canvas;
    if (!w || !h) return;
    canvas.width = Math.round(w * sharp);
    canvas.height = Math.round(h * sharp);
    const x = canvas.getContext('2d', { willReadFrequently: true }),
      R = (radius = Math.min(MOST, Math.min(w, h) / 2 / (1 + OUT) - 3)),
      // a circle by hand: it comes back almost to where it began
      line = (from, to, off, seed) => {
        x.beginPath();
        for (let i = 0, n = Math.ceil((to - from) * 24) + 1; i <= n; i++) {
          const a = from + ((to - from) * i) / n,
            r = R + off + 1.1 * Math.sin(a * 2 + seed) + 0.6 * Math.sin(a * 5 + 2 * seed);
          x.lineTo(r * Math.cos(a), r * Math.sin(a));
        }
        x.stroke();
      };
    x.scale(sharp, sharp);
    x.translate(w / 2, h / 2);
    x.rotate(-TAU / 4); // it begins at the top
    x.lineCap = 'round';
    // the way it will go, and where it begins
    x.lineWidth = 0.8;
    x.strokeStyle = `rgba(${INK}, 0.26)`;
    line(-0.1, TAU + 0.05, 0, 1);
    line(0.3, TAU * 0.8, 1.6, 4);
    x.beginPath();
    x.moveTo(R - 9, 0.6);
    x.lineTo(R + 9, -0.4);
    x.stroke();
    // the wave
    levels.forEach((level, i) => {
      const a = ((i + 0.5 + 0.5 * hand(i, 1)) / whole) * TAU,
        l = high(level) * (1 + 0.24 * hand(i, 2)),
        r0 = R * (1 - IN * l) - 1.5,
        r1 = R * (1 + OUT * l) + 1.5,
        lean = 0.012 * hand(i, 3);
      x.lineWidth = 1.25 + 0.5 * hand(i, 4);
      x.strokeStyle = `rgba(${INK}, ${(0.42 + 0.4 * l + 0.16 * hand(i, 5)).toFixed(2)})`;
      x.beginPath();
      x.moveTo(r0 * Math.cos(a - lean), r0 * Math.sin(a - lean));
      x.lineTo(r1 * Math.cos(a + lean), r1 * Math.sin(a + lean));
      x.stroke();
    });
    // the ring itself, as far as it is closed, and the point at which it is drawn
    if (!levels.length) return;
    const now = clip(levels.length / whole) * TAU;
    x.lineWidth = 2;
    x.strokeStyle = `rgba(${INK}, 0.9)`;
    line(0, now, 0, 1);
    if (now >= TAU) return;
    x.fillStyle = '#b9261f';
    x.beginPath();
    x.arc(R * Math.cos(now), R * Math.sin(now), 5, 0, TAU);
    x.fill();
  }

  new ResizeObserver(draw).observe(canvas);
  return {
    /** all: how loud every moment was until now, 0 to 1 */
    show(all) {
      levels = all;
      draw();
    },
    /** in pixels, for whatever is to lie inside of it */
    get radius() {
      return radius;
    },
  };
}
