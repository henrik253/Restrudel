// shapes.js: seven ways to fold the sheet. Each is one formula that repeats p times round the middle; its numbers
// come from the song. Every formula stands here twice: for the graphics chip (GLSL) and for the processor (fold),
// which measures how large a figure gets.
// A figure: { kind, p, q: [4], e: [4], d: [4] } . d is the melody: the first four waves of its line, mirrored, are
// the edge of every petal.
// FLAT: the size by which the open sheet is divided
export const KIND = { flower: 0, frill: 1, knot: 2, star: 3, skin: 4, whirl: 5, scales: 6 },
  FLAT = 0.9371;

export const GLSL = `
// a wave with creases, as in folded paper
float tri(float x) {
  return asin(.985 * cos(x)) * .7158;
}

float amount() {
  return uFold < 2. ? .5 * uFold : 1. + .25 * (uFold - 2.);
}

vec2 fold(vec2 z, vec4 q, float p) { // Field and Golubitsky, "Symmetry in Chaos"
  float m = dot(z, z), r = sqrt(m) + 1e-6, t = atan(z.y, z.x), rn = pow(r, p - 1.);
  return (q.x + q.y * m + q.z * rn * r * cos(p * t)) * z + q.w * rn * vec2(cos((p - 1.) * t), -sin((p - 1.) * t));
}

vec3 body(vec2 z0, int kind, vec4 q, vec4 e, vec4 d, float p, float ext) {
  float amt = amount(), full = min(amt, 1.), t = atan(z0.y, z0.x), r = length(z0) / .95 + 1e-6, c = cos(p * t);
  float edge = 1. + full * r * r * (d.x * c + d.y * cos(2. * p * t) + d.z * cos(3. * p * t) + d.w * cos(4. * p * t)),
      breath = .03 * sin(7. * r - uTime * TAU / 7.);
  // outside the disc this formula runs away: e.y is the highest place of the edge, it stays on the rim
  if (kind == 0) {
    vec2 z = z0 * (edge - full * r * r * e.y), b = z, c3 = z;
    float side = q.x < 0. ? -1. : 1., now = 1., up = 1.;
    for (int j = 0; j < 6; j++) {
      float s = clamp(uFold - float(j), 0., 1.);
      if (s <= 0.) break;
      s = s * s * (3. - 2. * s);
      vec2 w = fold(z * now, q, p) * now * side;
      c3 = mix(c3, b, s);
      b = mix(b, z, s);
      z = mix(z, w, s);
      up = mix(up, now, s);
      now *= side;
    }
    vec2 f = z / mix(${FLAT}, ext, full);
    float rb = length(b);
    return vec3(f, .55 * (rb - .55) + .2 * (length(c3) - .55) + uCup * (dot(f, f) - .45)
        + e.x * up * cos(p * atan(b.y, b.x)) * rb * rb + breath);
  }
  r *= edge;
  vec2 u = vec2(cos(t), sin(t));
  vec3 P;
  if (kind == 1) {
    P = vec3(r * u + amt * (q.x * pow(r, q.y) * vec2(cos((p - 1.) * t), -sin((p - 1.) * t))
        + e.x * pow(r, e.y) * vec2(cos((p + 1.) * t), sin((p + 1.) * t))),
        amt * (q.z * pow(r, q.w) * (e.w > .5 ? cos(.5 * p * t) : c) + e.z * r * r * r * cos(2. * p * t)));
  } else if (kind == 2) {
    float s = (r - .5) * q.z, b = q.w * sin(p * t + e.y) + e.z, R = mix(r, 1. + s * cos(b), full) + amt * q.x * c;
    P = vec3(R * vec2(cos(e.x * t), sin(e.x * t)), amt * (q.y * sin(p * t) + s * sin(b)));
  } else if (kind == 3) {
    float T = tri(p * t), k = mix(1., cos(TAU * e.x * r), e.y);
    P = vec3(r * (1. + amt * q.x * T * k) * u, amt * (q.y * (.5 - r) + q.z * r * T * k + q.w * tri(TAU * e.z * r)));
  } else if (kind == 4) {
    P = vec3(r * (1. + amt * .10 * c * r) * u,
        amt * (q.x * cos(3.14159 * e.x * r)
        + r * (q.y * sin(3.14159 * e.y * r + e.w) * c + q.z * cos(3.14159 * e.z * r) * cos(2. * p * t)
        + q.w * r * c)));
  } else if (kind == 5) {
    float w = t + amt * q.x * (log(r + .10) - .0953), v = p * t + e.y * sin(p * t);
    P = vec3(r * (1. + amt * q.y * cos(v) * r) * vec2(cos(w), sin(w)),
        amt * (q.z * r * cos(v + e.x) + q.w * exp(-r * r * 7.)));
  } else {
    float v = TAU * q.z * r + e.x, m = smoothstep(0., .22, r) * mix(1., c, e.y);
    P = vec3((r + amt * q.x / q.z * sin(v) * m) * u, amt * (q.y / q.z * cos(v) * m + q.w * (.5 - r)));
  }
  P *= .95 / mix(${FLAT}, ext, full);
  return vec3(P.xy, P.z + full * uCup * (dot(P.xy, P.xy) - .45) + breath);
}`;

const TAU = Math.PI * 2,
  tri = (x) => Math.asin(0.985 * Math.cos(x)) * 0.7158,
  clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)),
  mix = (a, b, t) => a + (b - a) * t,
  soft = (t) => {
    t = clamp(t);
    return t * t * (3 - 2 * t);
  };

// the same formulas once more: where a point of the sheet (r0 from 0 to 1, angle t) lies when the figure is folded f
// deep. Not yet divided by its size
export function pointOf(g, r0, t, f = 2) {
  const { kind, p, q, e, d } = g,
    amt = f < 2 ? 0.5 * f : 1 + 0.25 * (f - 2),
    full = Math.min(amt, 1);
  let r = r0 + 1e-6;
  const c = Math.cos(p * t),
    edge =
      1 +
      full * r * r * (d[0] * c + d[1] * Math.cos(2 * p * t) + d[2] * Math.cos(3 * p * t) + d[3] * Math.cos(4 * p * t));
  if (kind === 0) {
    const rim = 0.95 * r * (edge - full * r * r * e[1]);
    let x = rim * Math.cos(t),
      y = rim * Math.sin(t),
      bx = x,
      by = y,
      cx = x,
      cy = y,
      now = 1,
      up = 1;
    const side = q[0] < 0 ? -1 : 1;
    for (let j = 0; j < 6; j++) {
      const s = soft(f - j);
      if (s <= 0) break;
      const X = x * now,
        Y = y * now,
        m = X * X + Y * Y,
        n = Math.sqrt(m) + 1e-6,
        w = Math.atan2(Y, X),
        rn = n ** (p - 1),
        k = q[0] + q[1] * m + q[2] * rn * n * Math.cos(p * w),
        u = (k * X + q[3] * rn * Math.cos((p - 1) * w)) * now * side,
        v = (k * Y - q[3] * rn * Math.sin((p - 1) * w)) * now * side;
      cx = mix(cx, bx, s);
      cy = mix(cy, by, s);
      bx = mix(bx, x, s);
      by = mix(by, y, s);
      x = mix(x, u, s);
      y = mix(y, v, s);
      up = mix(up, now, s);
      now *= side;
    }
    const rb = Math.hypot(bx, by);
    return [
      x,
      y,
      0.55 * (rb - 0.55) + 0.2 * (Math.hypot(cx, cy) - 0.55) + e[0] * up * Math.cos(p * Math.atan2(by, bx)) * rb * rb,
    ];
  }
  r *= edge;
  let P;
  const C = Math.cos(t),
    S = Math.sin(t);
  if (kind === 1) {
    const a = amt * q[0] * r ** q[1],
      b = amt * e[0] * r ** e[1];
    P = [
      r * C + a * Math.cos((p - 1) * t) + b * Math.cos((p + 1) * t),
      r * S - a * Math.sin((p - 1) * t) + b * Math.sin((p + 1) * t),
      amt * (q[2] * r ** q[3] * (e[3] > 0.5 ? Math.cos(0.5 * p * t) : c) + e[2] * r ** 3 * Math.cos(2 * p * t)),
    ];
  } else if (kind === 2) {
    const s = (r - 0.5) * q[2],
      b = q[3] * Math.sin(p * t + e[1]) + e[2],
      R = mix(r, 1 + s * Math.cos(b), full) + amt * q[0] * c;
    P = [R * Math.cos(e[0] * t), R * Math.sin(e[0] * t), amt * (q[1] * Math.sin(p * t) + s * Math.sin(b))];
  } else if (kind === 3) {
    const T = tri(p * t),
      k = mix(1, Math.cos(TAU * e[0] * r), e[1]),
      R = r * (1 + amt * q[0] * T * k);
    P = [R * C, R * S, amt * (q[1] * (0.5 - r) + q[2] * r * T * k + q[3] * tri(TAU * e[2] * r))];
  } else if (kind === 4) {
    const R = r * (1 + amt * 0.1 * c * r);
    P = [
      R * C,
      R * S,
      amt *
        (q[0] * Math.cos(Math.PI * e[0] * r) +
          r *
            (q[1] * Math.sin(Math.PI * e[1] * r + e[3]) * c +
              q[2] * Math.cos(Math.PI * e[2] * r) * Math.cos(2 * p * t) +
              q[3] * r * c)),
    ];
  } else if (kind === 5) {
    const w = t + amt * q[0] * (Math.log(r + 0.1) - 0.0953),
      v = p * t + e[1] * Math.sin(p * t),
      R = r * (1 + amt * q[1] * Math.cos(v) * r);
    P = [R * Math.cos(w), R * Math.sin(w), amt * (q[2] * r * Math.cos(v + e[0]) + q[3] * Math.exp(-r * r * 7))];
  } else {
    const v = TAU * q[2] * r + e[0],
      m = soft(r / 0.22) * mix(1, c, e[1]),
      R = r + ((amt * q[0]) / q[2]) * Math.sin(v) * m;
    P = [R * C, R * S, amt * ((q[1] / q[2]) * Math.cos(v) * m + q[3] * (0.5 - r))];
  }
  return P.map((x) => 0.95 * x);
}

// How far a figure reaches (ext), how much it grows by perspective (grow), and where its first petal lies (first, in
// turns): so that every figure fills the same circle and one petal points up
export function measure(g) {
  g.q ??= [0, 0, 0, 0];
  g.e ??= [0, 0, 0, 0];
  g.d ??= [0, 0, 0, 0];
  if (g.kind === 0) {
    g.e = [...g.e];
    g.e[1] = 0;
    for (let k = 0; k <= 89; k++)
      g.e[1] = Math.max(
        g.e[1],
        g.d.reduce((a, x, i) => a + x * Math.cos((((i + 1) * k) / 89) * Math.PI), 0),
      );
  }
  let ext = 0;
  const seen = [],
    N = g.kind === 2 ? 233 * g.e[0] : 233;
  for (const f of g.kind === 0 ? [2, 2.4, 3] : [2])
    for (let i = 1; i <= 34; i++)
      for (let k = 0; k < N; k++) {
        const t = (k / N) * TAU,
          [x, y, z] = pointOf(g, i / 34, t, f),
          R = Math.hypot(x, y);
        if (!(R < 1e3)) return Object.assign(g, { ext: Infinity, grow: 1, first: 0 });
        ext = Math.max(ext, R);
        seen.push(R, z, Math.atan2(y, x));
      }
  let grow = 1,
    cx = 0,
    cy = 0;
  for (let i = 0; i < seen.length; i += 3) {
    const R = seen[i] / ext,
      z = (g.kind === 0 ? seen[i + 1] : seen[i + 1] / ext) + 0.6 * (R * R - 0.45);
    grow = Math.max(grow, (R * 3.2) / (3.2 - z));
    if (R > 0.955) {
      cx += Math.cos(g.p * seen[i + 2]);
      cy += Math.sin(g.p * seen[i + 2]);
    }
  }
  return Object.assign(g, { ext, grow, first: Math.atan2(cy, cx) / TAU / g.p });
}
