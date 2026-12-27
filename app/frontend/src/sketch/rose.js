// rose.js: the drawing. The disc is a sheet of polar paper: straight rays and circles, drawn as lines of many small
// points of graphite. At rest the rays are wound up along golden spirals and the sheet is a whirlpool. Music folds
// the sheet with one formula out of shapes.js, and the numbers in it come from the song. Silence is pencil, sound is
// ink: every tone inks a circle of its own, every pulse paints a petal.
import { GLSL, FLAT, measure } from './shapes.js';
import { RINGS, STRANDS, PEARLS, GROW, rosettes } from './lace.js';

const VERT = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
// 0 rays, 1 circles, 2 the circles of the tones, 5 marks of the hand: ribbons, one instance per line; 3 the sheet
// itself, as a mesh: shadow, colour and depth; the rings round the drawing: 7 their lines, 8 their paint, 9 their
// pearls
uniform int uKind;
uniform ivec2 uLines; // how many lines, how many points on each
uniform int uBars; // how many rays the wave was made for
uniform float uN, uTime, uHand8, uFlow, uSpin, uPx, uFold, uOpen, uWhirl, uDeep, uTurn, uGain, uSound, uMix, uHole,
    uCup, uCount, uShift, uDraw, uShake;
uniform vec4 uTone[60]; // the tones: radius, how much ink, how far the pen is on its way round, how wet
uniform ivec2 uKinds; // which formula: the figure now and the next one
uniform vec4 uQ[2], uE[2], uD[2]; // their numbers
uniform vec2 uP, uExt, uAspect, uCenter;
uniform float uSize, uTilt, uDist, uYaw, uPixel; // uPixel: one pixel in units of the picture
uniform sampler2D uRings, uMarks, uPlan;
uniform int uFirst; // the first mark of a group
uniform float uWrite; // how much of the group is written
uniform float uTwist; // a whole group can be turned
uniform vec4 uForm;
uniform vec3 uTouch, uHand;
// the rings of lace.js, five for each: shape and height; radius, strands, how far they are open, how far the pen is;
// colour, strength, seconds since it was finished, odd or even; four pearls
uniform vec4 uRing[${RINGS * 5}];
uniform vec2 uEnds; // below this height there are no rings, and over so much they fade
out vec4 vInk; // lines: pencil, ink, wet ink, - ; seeds: shadow, colour, -, -
out vec2 vEdge; // across a line: where we are, and half its width, in pixels
out float vDeep; // how far away: what lies behind the sheet is hidden
const float TAU = 6.283185307179586;
const float SPIRAL = 3.2643; // 1 / 0.30635: a golden spiral grows by 1.618 every quarter turn

float hash(uint n) {
  n = (n << 13U) ^ n;
  n = n * (n * n * 15731U + 789221U) + 1376312589U;
  return float(n & 0x7fffffffU) / 2147483647.;
}

// smooth noise, 0 to 1
float slow(float x, uint seed) {
  float i = floor(x), f = x - i;
  f = f * f * (3. - 2. * f);
  uint k = uint(int(i) + 4096) * 7919U + seed * 104729U;
  return mix(hash(k), hash(k + 7919U), f);
}

${GLSL} vec4 note(float r) {
  float at = min(r, 1.) * 255.;
  int k = int(at);
  return mix(texelFetch(uRings, ivec2(k, 0), 0), texelFetch(uRings, ivec2(min(k + 1, 255), 0), 0), fract(at));
}
float whirl;
vec3 place(float r0, float th, vec4 own) { // from the flat sheet into the figure
  r0 = max(r0, .0008); // the very middle has no direction
  float a = th - whirl * SPIRAL * log(r0 + .035);
  vec2 seed = r0 * .95 * (1. + own.y) * vec2(cos(a), sin(a));
  vec3 P = body(seed, uKinds.x, uQ[0], uE[0], uD[0], uP.x, uExt.x);
  if (uMix > .001) P = mix(P, body(seed, uKinds.y, uQ[1], uE[1], uD[1], uP.y, uExt.y),
      smoothstep(0., 1., clamp(uMix * 1.6 - .6 * r0, 0., 1.)));
  P.z = mix(P.z, uDeep * (.5 - .42 / (.22 + 1.5 * r0)) + own.y * 2., whirl);
  P.xy *= mix(1., 1.16, whirl);
  return P;
}

// a ring: a strand is the same curve once more, turned
float strand(int j, float i, float th) {
  vec4 a = uRing[5 * j], b = uRing[5 * j + 1];
  float t = uP.x * th + i * TAU / max(b.y, 1.) * b.z;
  return exp(b.x + a.w * (a.x * cos(t) + a.y * cos(2. * t) + a.z * cos(3. * t)));
}

void lay(vec2 xy, out vec2 at, out float k) {
  float c = cos(uTilt), d = uDist / uSize;
  k = d / (d - xy.y * sin(uTilt));
  at = vec2(xy.x, xy.y * c) * k * uSize;
}

float above(vec2 xy) { return smoothstep(uEnds.x, uEnds.x + uEnds.y, xy.y * uAspect.y + uCenter.y); }

void main() {
  if (uKind > 6) {
    int each = uKind == 7 ? ${STRANDS + 1} : uKind == 8 ? ${STRANDS} : 1, j = gl_InstanceID / each,
        i = gl_InstanceID % each;
    vec4 a = uRing[5 * j], b = uRing[5 * j + 1], c = uRing[5 * j + 2];
    vDeep = .98;
    vInk = vec4(0.);
    vEdge = vec2(0., .5);
    gl_Position = vec4(9., 9., 9., 1.);
    vec2 xy;
    float k;
    bool open_ = b.w >= 1.;
    if (b.y < .5) return;
    float g = c.y * uGain, wet = open_ ? exp(-c.z / .8) : 1.;
    if (uKind == 9) { // pearls sit on the circle at the inner edge of the ring
      gl_PointSize = 1.;
      int copy = gl_VertexID / ${PEARLS}, m = gl_VertexID % ${PEARLS};
      vec4 d = uRing[5 * j + 3 + m / 2];
      vec2 e = (m & 1) == 0 ? d.xy : d.zw;
      if (e.y < .01) return;
      float f = c.w > .5 ? 1. - e.x : e.x,
          th = 3.14159265 / uP.x * ((copy & 1) == 1 ? -f : f) + TAU / uP.x * float(copy >> 1),
          r = exp(b.x - .5 * ${GROW.toFixed(5)});
      if ((copy & 1) == 1 && (f < .004 || f > .996)) return;
      lay(r * vec2(sin(th), cos(th)), xy, k);
      g *= above(xy);
      gl_Position = vec4(xy * uAspect + uCenter, vDeep, 1.);
      gl_PointSize = max(2., e.y * uPx * k);
      vEdge = vec2(0., -2.);
      vInk = vec4(0., g * (1. - wet), g * wet, 0.);
      return;
    }
    int n = uLines.y;
    float s = float(gl_VertexID >> 1) / float(n - 1), th = s * TAU, own = float(i) - .5 * (b.y - 1.),
        side = float(gl_VertexID & 1);
    bool line = i == ${STRANDS};
    if (!line && float(i) >= b.y) return;
    // paint: every strand lays a thin coat between its curve and the inner circle; where they lie over each other it
    // gets deeper, as with water colour
    if (uKind == 8) {
      if (!open_) return;
      float r = side > .5 ? strand(j, own, th) : exp(b.x - a.w);
      lay(r * vec2(sin(th), cos(th)), xy, k);
      float coat = min(1., b.z) * g * above(xy);
      gl_Position = vec4(xy * uAspect + uCenter, vDeep, 1.);
      vInk = vec4(-.8 * (1. - coat), .8, .8 * (.55 / b.y - .24) / .62, .8 * c.x);
      vEdge = vec2(0., -20.);
      return;
    }
    // how far this point is on the way of the pen: 0 where it starts, 1 where it stops
    float f = 1. - abs(2. * fract(uP.x * s + .5) - 1.);
    f = 1. - f;
    if (c.w > .5) f = 1. - f;
    float r = line ? exp(b.x - .5 * ${GROW.toFixed(5)}) : strand(j, own, th), e = .5 * TAU / float(n - 1),
        r1 = line ? r : strand(j, own, th - e), r2 = line ? r : strand(j, own, th + e);
    if (!line && !open_ && i != int(.5 * b.y)) return;
    vec2 p1, p2;
    float k2;
    lay(r * vec2(sin(th), cos(th)), xy, k);
    lay(r1 * vec2(sin(th - e), cos(th - e)), p1, k2);
    lay(r2 * vec2(sin(th + e), cos(th + e)), p2, k2);
    vec2 dir = normalize(p2 - p1);
    // far rings do not get thicker: they are leaving the sheet
    float seen = line ? smoothstep(0., .4, b.w) * .5 : open_ ? (i == int(.5 * b.y) ? 1. : smoothstep(0., .12, b.z))
        : 1. - smoothstep(b.w - .02, b.w, f), wide = line ? .7 : mix(1.15, 2.6, wet),
        half_ = .5 * uPx * wide * min(1.08, pow(r, .3)), out_ = half_ + .8, m = side < .5 ? -1. : 1.;
    g *= seen * above(xy);
    vInk = line ? vec4(g, 0., 0., 0.) : vec4(0., g * (1. - wet) * .92, g * wet, 0.);
    gl_Position = vec4((xy + vec2(-dir.y, dir.x) * m * out_ * uPixel) * uAspect + uCenter, 0., 1.);
    vEdge = vec2(m * out_, half_);
    return;
  }
  // notes, letters, axes, measures: strokes with places of their own; the fourth number holds beginning, length,
  // width, colour, tremble
  if (uKind == 5) {
    int row = uFirst + gl_InstanceID, i = gl_VertexID >> 1, n = uLines.y;
    vec4 p = texelFetch(uMarks, ivec2(i, row), 0), a = texelFetch(uMarks, ivec2(max(i - 1, 0), row), 0),
        b = texelFetch(uMarks, ivec2(min(i + 1, n - 1), row), 0);
    float s = float(i) / float(n - 1), from = texelFetch(uMarks, ivec2(0, row), 0).w,
        dur = texelFetch(uMarks, ivec2(1, row), 0).w, w = texelFetch(uMarks, ivec2(2, row), 0).w,
        ink = texelFetch(uMarks, ivec2(3, row), 0).w, shake = texelFetch(uMarks, ivec2(4, row), 0).w,
        grey = texelFetch(uMarks, ivec2(5, row), 0).w;
    uint L = uint(row) + 5000U;
    float seen = 1. - smoothstep(-.03, .0, s - (uWrite - from) / dur),
        len = 3. + 21. * texelFetch(uMarks, ivec2(6, row), 0).w;
    mat2 T = mat2(cos(uTwist), sin(uTwist), -sin(uTwist), cos(uTwist));
    vec2 xy = T * p.xy * uSize, d = normalize(T * (b.xy - a.xy) + 1e-7);
    if (uTilt != 0.) {
      float c = cos(uTilt);
      xy = vec2(xy.x, xy.y * c) * uDist / (uDist - xy.y * sin(uTilt));
      d = normalize(vec2(d.x, d.y * c));
    }
    xy += ((vec2(slow(s * len, L * 3U + 1U), slow(s * len, L * 3U + 2U)) - .5) * 1.7
        + (vec2(slow(s * len * 2., L * 5U + uint(uHand8) * 911U),
        slow(s * len * 2., L * 5U + uint(uHand8) * 911U + 50021U)) - .5) * .7) * uShake * shake;
    float press = p.z * mix(.72, 1.16, slow(s * len * .8, L * 7U)), half_ = .5 * uPx * w * mix(.75, 1.1, press),
        out_ = half_ + .8, m = (gl_VertexID & 1) == 0 ? -1. : 1.;
    vEdge = vec2(m * out_, half_);
    float g = press * seen * grey * uGain;
    vInk = ink < .5 ? vec4(g, 0., 0., 0.) : ink < 1.5 ? vec4(0., g, 0., 0.) : ink < 2.5 ? vec4(0., 0., g, 0.)
        : vec4(0., 0., 0., g);
    gl_Position = vec4((xy + vec2(-d.y, d.x) * m * out_ * uPixel) * uAspect + uCenter, 0., 1.);
    return;
  }
  whirl = uWhirl * (1. - smoothstep(0., 1., clamp(uFold, 0., 1.)));
  vDeep = -1.;
  int id = gl_VertexID, k = gl_InstanceID;
  float line = 0., s = 0., r0 = 0., th = 0., weight = 1., inked = 0., wet = 0., seen = 1., wide = 1., f0 = 0.;
  bool ray = uKind == 0, seed = uKind > 2, mesh = uKind == 3;
  if (!seed) s = float(id >> 1) / float(uLines.y - 1);
  // the seeds of a sunflower: each one 137.5 degrees from the one before
  if (mesh) {
    r0 = float(k + (id & 1)) / float(uLines.x);
    th = float(id >> 1) / float(uLines.y) * TAU;
  } else if (seed) {
    float f = (float(id) + .5) / uN;
    f0 = f;
    r0 = sqrt(f);
    th = float(uint(id) * 2654435769U) * 2.3283064365386963e-10 * TAU;
  } else if (uKind == 2) { // one circle for every tone, drawn from the top down both sides at the same time
    line = 900. + float(k);
    vec4 T = uTone[k];
    r0 = T.x;
    th = s * TAU;
    float half_ = 1. - abs(1. - 2. * s);
    seen = T.y > .003 ? 1. - smoothstep(T.z - .012, T.z + .002, half_) : 0.;
    inked = T.y;
    wet = T.w;
  } else if (ray) {
    line = float(k);
    float h = hash(uint(k) + 31U);
    // like on polar paper: only few lines run to the middle
    float from = mix(k % 8 == 0 ? .02 : k % 4 == 0 ? .07 : k % 2 == 0 ? .14 : .24, k % 2 == 0 ? .012 : .10, whirl);
    if (uKinds.x == 2) from *= 1. - min(1., .5 * uFold); // the middle of a knot is the other edge of its ribbon
    r0 = mix(from, 1. - .05 * h * h, s);
    th = (line + .5) / float(uLines.x) * TAU + uSpin * whirl;
    weight = mix(.8, 1., whirl) * smoothstep(0., .06, s) * (1. - smoothstep(mix(.93, .72, whirl), 1., s));
  } else {
    line = 300. + float(k);
    float h = hash(uint(k) + 77U), f = fract((float(k) + .5) / float(uLines.x) - uFlow);
    r0 = mix(f, pow(f, 1.4), whirl) + .004 * (s - .5) * h;
    th = (s * 1.012 + h) * TAU;
    weight = smoothstep(0., .05, f) * (1. - smoothstep(.955, 1., f)) * smoothstep(0., .006, s)
        * (1. - smoothstep(.994, 1., s));
  }
  uint L = uint(line);
  // lines come one after another, each from its beginning to its end
  if (uDraw < 1. && uKind < 2) {
    float start = (ray ? .30 : 0.) + .5 * hash(L + 5U);
    seen *= 1. - smoothstep(-.02, .0, s - (uDraw - start) / .2);
  }
  vec4 own = note(r0);
  vec3 P = place(r0, th, own);
  float e = .006;
  vec3 U = place(r0 + e, th, own) - P, V = place(r0, th + e / max(r0, .05), own) - P;

  // a touch on one petal moves all petals alike, like the glass in a kaleidoscope
  if (uTouch.z > .001) {
    float seg = TAU / uP.x, r = length(P.xy), an = atan(P.y, P.x), k = floor(an / seg + .5), A = an - k * seg,
        m = A < 0. ? -1. : 1.;
    A *= m;
    vec2 v = vec2(r - uTouch.x, (A - uTouch.y) * r);
    float g = uTouch.z * exp(-dot(v, v) * 34.) / (length(v) + .05) * .13;
    A += v.y * g * sin(A / seg * TAU) / max(r, .13);
    r += v.x * g;
    an = k * seg + m * A;
    P = vec3(r * cos(an), r * sin(an), P.z + uTouch.z * .21 * exp(-dot(v, v) * 34.));
  }
  float R = length(P.xy);

  float ct = cos(uTurn), st = sin(uTurn), cy = cos(uYaw), sy = sin(uYaw), cx = cos(uTilt), sx = sin(uTilt);
  mat3 M;
#define SPIN(v) { v = vec3(-v.y, v.x, v.z * uOpen); v.xy = mat2(ct, st, -st, ct) * v.xy; v = vec3(v.x * cy + v.z * sy, v.y, -v.x * sy + v.z * cy); v = vec3(v.x, v.y * cx - v.z * sx, v.y * sx + v.z * cx); }
  vec3 q = P;
  {
    vec3 w = vec3(P.xy, P.z * max(1., .5 / max(uOpen, .001)));
    SPIN(w) vDeep = clamp(-w.z / 3., -1., 1.);
  }
  SPIN(q) SPIN(U) SPIN(V)   vec3 n = normalize(cross(U, V) + vec3(0., 0., 1e-9));
  if (n.z < 0.) n = -n;
  // light from the upper left, as on every drafting table
  float lamp = clamp(dot(n, normalize(vec3(-.52, .62, .60))), 0., 1.);
  float d = uDist - q.z, persp = uDist / max(d, .05);
  vec2 xy = q.xy * persp * uSize;
  float near = smoothstep(.05, .5, d);
  vec3 T3 = ray ? U : V;
  vec2 along = normalize(T3.xy * persp + q.xy * persp * persp / uDist * T3.z + 1e-9);
  float shade = (mix(1.6, .30, lamp) + .30 * pow(1. - n.z, 4.)) * mix(.55, 1.2, smoothstep(-.6, .6, q.z));

  float form = uForm.x + uForm.y + uForm.z, broad = 1.;
#define LATER(x) smoothstep(0., 1., clamp((x) * 1.6 - .6 * v, 0., 1.))
  // unrolled like dough: every ray becomes a bar of the wave, the circles become the lines of a stave, later the
  // ruled lines under the code
  if (form > .001 && uKind < 2) {
    float v = ray ? (float(k) + .5) / float(uLines.x) : .5;
    float nn = LATER((uForm.y + uForm.z) / form), c = LATER(uForm.z / form), go = LATER(form);
    int row = ray ? 0 : 3;
    vec4 a = texelFetch(uPlan, ivec2(k, row), 0), b = texelFetch(uPlan, ivec2(k, row + 1), 0),
        d3 = texelFetch(uPlan, ivec2(k, row + 2), 0);
    if (!ray) {
      float x = s * float(uBars) - .5;
      int i = int(clamp(floor(x), 0., float(uBars - 1))), j = min(i + 1, uBars - 1);
      vec4 A = texelFetch(uPlan, ivec2(i, 0), 0), B = texelFetch(uPlan, ivec2(j, 0), 0);
      float f = clamp(x - float(i), 0., 1.);
      vec2 w = mix(A.zw, B.zw, vec2(f, f * f * (3. - 2. * f)));
      a = vec4(w.x, w.y * (1. - 2. * r0), w.x + .01, w.y * (1. - 2. * r0));
    }
    vec2 p0 = ray ? mix(a.xy, a.zw, s) : a.xy, p1 = mix(b.xy, b.zw, s), p2 = mix(d3.xy, d3.zw, s),
        to = mix(mix(p0, p1, nn), p2, c);
    float w0 = ray ? 1.9 : .45, w1 = distance(b.xy, b.zw) > .001 ? 1.1 : 0.,
        w2 = distance(d3.xy, d3.zw) > .001 ? 1.1 : 0.;
    vec2 dir = mix(mix(a.zw - a.xy, b.zw - b.xy, nn), d3.zw - d3.xy, c);
    along = normalize(mix(along, normalize(dir + 1e-6), go) + 1e-6);
    xy = mix(xy, to, go);
    weight *= mix(1., mix(mix(w0, w1, nn), w2, c), go);
    persp = mix(persp, 1., go);
    near = mix(near, 1., go);
    shade = mix(shade, 1., go);
    if (ray) broad = mix(1., 2.6, go * (1. - nn));
    if (uHand.z > .001) {
      vec2 e1 = xy - uHand.xy, e2 = xy - vec2(-uHand.x, uHand.y);
      xy += go * .13 * uHand.z
          * (e1 / (length(e1) + .05) * exp(-dot(e1, e1) * 21.) + e2 / (length(e2) + .05) * exp(-dot(e2, e2) * 21.));
    }
  }
  // the hand: every line trembles a little, slowly, and a bit differently eight times a second
  if (!seed) {
    float len = ray ? 5. : 21.;
    vec2 w = vec2(slow(s * len, L * 3U + 1U), slow(s * len, L * 3U + 2U)) - .5,
        b = vec2(slow(s * len * 2.3, L * 5U + uint(uHand8) * 911U),
        slow(s * len * 2.3, L * 5U + uint(uHand8) * 911U + 50021U)) - .5;
    xy += (w * 1.5 + b * .6) * uShake;
  }
  float hole = smoothstep(uHole - .02, uHole + .02, R + step(uHole, .001));
  if (seed) {
    gl_PointSize = max(1., uPx * persp);
    gl_Position = vec4(xy * uAspect + uCenter, mesh ? vDeep : 0., 1.);
    vEdge = vec2(mesh ? -9. : -1.);
    // knots and whirls are painted along the sheet, the others as they lie
    if (mesh) {
      vEdge.x = hole;
      vec2 own_ = vec2(cos(th), sin(th)), way = normalize(P.xy + 1e-6);
      vInk = vec4(1. - lamp, r0,
          mix(uKinds.x == 2 || uKinds.x == 5 ? own_ : way, uKinds.y == 2 || uKinds.y == 5 ? own_ : way, uMix));
      return;
    }
    vInk = vec4(0., near, 0., 0.) * hole * uGain;
    return;
  }
  float press = mix(.45, 1.15, slow(s * (ray ? 4. : 13.), L * 7U + 3U)); // the pressure of the hand
  float full = weight * press * shade * near * hole * seen * uGain;
  if (uKind == 2) {
    wide = 1.15 * mix(.6, 1.4, slow(s * 9., L * 11U)) * mix(1.3, .75, lamp) * mix(.7, 1.25, inked) * (1. + .35 * wet);
    vInk = vec4(0., inked * (1. - wet), inked * wet, 0.) * seen * near * hole * uGain;
  } else {
    wide = mix(.8, 1.15, press) * broad;
    vInk = vec4(full * mix(1., .6, uSound), 0., 0., 0.);
  }
  if (form > .001) vDeep = mix(vDeep, -1., smoothstep(0., .3, form));
  // a line is a ribbon: two points for every step, one on each side
  float half_ = .5 * uPx * wide * clamp(persp, .7, 1.8), out_ = half_ + .8, m = (id & 1) == 0 ? -1. : 1.;
  vEdge = vec2(m * out_, half_);
  gl_Position = vec4((xy + vec2(-along.y, along.x) * m * out_ * uPixel) * uAspect + uCenter, 0., 1.);
}`;

const DOT = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec4 vInk;
in vec2 vEdge;
in float vDeep;
out vec4 o;
uniform sampler2D uDepth, uGrain, uRings;
uniform vec2 uSheet, uP;
uniform float uHidden, uShift, uCount, uPool, uPigment, uTone1, uPxl;
// every petal, clockwise from the top: how far it is painted, and where its colour lies in the colours of the song
uniform vec2 uPetal[16];

void main() {
  // the paint of the rings: the coats add up
  if (vEdge.y < -15.) {
    o = vInk;
    return;
  }
  if (vEdge.y < -1.5 && vEdge.y > -3.) {
    o = vInk * (1. - smoothstep(.36, .48, length(gl_PointCoord - .5)))
        * (1. - uHidden * smoothstep(.006, .020, vDeep - (2. * texture(uDepth, gl_FragCoord.xy / uSheet).r - 1.)));
    return;
  }
  if (vEdge.y < -5.) { // the sheet itself. Whoever fills a petal with a brush does not stop exactly at its border
    if (vEdge.x < .5) discard;
    vec2 P = vInk.zw;
    float w = texture(uGrain, gl_FragCoord.xy / uPxl * .0017).g
        + .5 * texture(uGrain, gl_FragCoord.xy / uPxl * .0061).g - .75;
    float side = fract(1. - atan(P.y, P.x) / 6.283185307 - uShift) * uP.x + .10 * w;
    int all = int(uP.x + .5), one = int(floor(side) + uP.x) % all;
    vec2 a = uPetal[one], b = uPetal[(one + 1) % all];
    float m = smoothstep(.42, .58, fract(side)), lit = mix(a.x, b.x, m),
        tone = mix(a.x * a.y, b.x * b.y, m) / max(lit, 1e-4);
    // every tone lays a second colour over its own circle
    float q = clamp(vInk.y + .016 * w, 0., 1.) * 255.;
    int k = int(q);
    vec2 ring = mix(texelFetch(uRings, ivec2(k, 0), 0).zw, texelFetch(uRings, ivec2(min(k + 1, 255), 0), 0).zw,
        fract(q));
    tone = mix(tone, ring.y / max(ring.x, 1e-4), min(1., ring.x));
    lit *= uCount * (1. + .40 * min(1., ring.x));
    float pool = uPool * (1. - smoothstep(.50, .95, vInk.y + .25 * w));
    if (pool > lit) {
      lit = pool;
      tone = uPigment;
    }
    o = vec4(vInk.x, lit, lit * vInk.x, lit * tone) * uTone1;
    return;
  }
  // what lies behind the sheet is only guessed
  float behind = uHidden * smoothstep(.006, .020, vDeep - (2. * texture(uDepth, gl_FragCoord.xy / uSheet).r - 1.));
  o = vInk * (1. - behind)
      * (vEdge.y < 0. ? 1. - smoothstep(.30, .52, length(gl_PointCoord - .5))
      : clamp(vEdge.y + .5 - abs(vEdge.x), 0., 1.));
}`;

const QUAD = `#version 300 es
out vec2 v;

void main() {
  v = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(v * 2. - 1., 0., 1.);
}`;

const SMALL = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 v;
out vec4 o;
uniform sampler2D uTex;
uniform vec2 uDir;

void main() {
  o = .25 * (texture(uTex, v + uDir) + texture(uTex, v - uDir) + texture(uTex, v + vec2(uDir.x, -uDir.y))
      + texture(uTex, v + vec2(-uDir.x, uDir.y)));
}`;

const BLUR = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 v;
out vec4 o;
uniform sampler2D uTex;
uniform vec2 uDir;

void main() {
  vec4 s = texture(uTex, v) * .1964;
  s += (texture(uTex, v + uDir * 1.4118) + texture(uTex, v - uDir * 1.4118)) * .2969;
  s += (texture(uTex, v + uDir * 3.2941) + texture(uTex, v - uDir * 3.2941)) * .0945;
  s += (texture(uTex, v + uDir * 5.1765) + texture(uTex, v - uDir * 5.1765)) * .0104;
  o = s;
}`;

// the sheet of paper, and what graphite, water colour and ink do on it
const FINAL = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 v;
out vec4 o;
uniform sampler2D uTex, uSmear, uWash, uGrain;
uniform vec3 uPaper, uLead, uInk, uWet, uBlue, uPigments[16];
uniform vec2 uScale, uStep;
uniform float uDim, uEdge, uPxl, uShift;
uniform vec4 uRoom;
uniform vec3 uTape;
uniform vec3 uDesk;
uniform sampler2D uDepth;

void main() {
  vec2 gp = gl_FragCoord.xy - vec2(0., uShift); // a place on the paper, also when the paper is scrolled
  vec4 g = texture(uGrain, gp * uScale), g2 = texture(uGrain, gp * uScale * .137 + .37),
      g3 = texture(uGrain, gp.yx * uScale * .061 + .71);
  float tooth = g.r, cloud = g2.g;
  vec3 c = uPaper * (1. - .035 * (tooth - .5) - .05 * (cloud - .5)
      - .10 * smoothstep(.35, 1.25, length((v - vec2(.42, .60)) * vec2(1., .9))));
  c *= 1. - .10 * g.b; // a few fibres
  vec4 l = texture(uTex, v) * uDim, sm = texture(uSmear, v) * uDim,
      w = texture(uWash, v + (g2.gb - .5) * .004) * uDim;
  // water colour: even inside, darker where it dried at the rim, and it settles in the pits of the paper
  float a = smoothstep(.22, .34, w.g), rim = a * (1. - smoothstep(.34, .72, w.g)),
      pool = a * (.20 + .34 * rim + .62 * w.b + .30 * max(0., w.g - .9)) * mix(.74, 1.26, tooth)
      * mix(.45, 1.55, .5 * (cloud + g3.g)) * clamp(1. + min(w.r, 0.) / max(w.g, 1e-3), 0., 1.);
  float place = clamp(w.a / max(w.g, 1e-4), 0., 1.) * 15.;
  int i0 = int(place);
  vec3 pigment = mix(uPigments[i0], uPigments[min(i0 + 1, 15)], fract(place));
  c *= exp(-pool * (1. - pigment) * 1.7);
  // the outline: where one part of the sheet ends in front of another, or in front of the paper
  // the hand does not follow the edge exactly
  vec2 h = v + (vec2(g3.g, g2.g) - .5) * uStep * 5.;
  float e = 0.;
  for (int i = 0; i < 8; i++) {
    float w = float(i) * .7853982 + .39;
    vec2 d = vec2(cos(w), sin(w)) * uStep * (.75 + .5 * g2.r);
    e += smoothstep(.008, .022, abs(texture(uDepth, h + d).r - texture(uDepth, h - d).r));
  }
  float rimline = smoothstep(.10, .60, e / 8.) * uEdge * mix(.35, 1.25, g3.g);
  // graphite rubbed soft with a finger, then the lines: they only catch the high places of the paper
  float soft = .30 * smoothstep(.30, 1.05, w.r) + .05 * sm.r;
  c = mix(c, uLead, clamp(soft * mix(.6, 1.2, tooth), 0., .5));
  vec2 hp = gl_FragCoord.xy / uPxl - uRoom.xy;
  float rub = 0.;
  for (int i = 0; i < 3; i++) {
    vec2 q = hp - (i == 0 ? vec2(.71, -.05) : i == 1 ? vec2(-.80, .33) : vec2(.34, -.87)) * uRoom.zw;
    float w = i == 1 ? 1.1 : .45;
    q = vec2(q.x * cos(w) + q.y * sin(w), q.y * cos(w) - q.x * sin(w)) / (i == 0 ? vec2(46., 17.) : vec2(34., 13.));
    rub += exp(-dot(q, q)) * smoothstep(.25, .75, g3.g * .5 + .5 * texture(uGrain, gp * uScale * .4).g);
  }
  c = mix(c, uLead, .15 * rub * mix(.5, 1.3, tooth) * step(1., uRoom.z)); // where a hand rested on the graphite
  float blue = smoothstep(.0, 1.5, l.a * 1.6 - .60 * tooth + .08);
  c = mix(c, uBlue, .80 * blue);
  float lead = smoothstep(.0, 1.5, (l.r + rimline) * 1.6 - .55 * tooth + .10);
  c = mix(c, uLead, .84 * lead);
  float done = smoothstep(.3, .7, w.g), ink = 1. - exp(-(l.g + .8 * rimline * done) * mix(3.4, 2.2, tooth)),
      wet = 1. - exp(-l.b * 3.);
  c = mix(c, uInk, ink * .96);
  c = mix(c, uWet, wet * .97);
  // the sheet lies on a drawing board, held by four pieces of tape
  vec2 px = gl_FragCoord.xy / uPxl, q = abs(px - uRoom.xy) - uRoom.zw;
  float out_ = length(max(q, 0.)) + min(max(q.x, q.y), 0.);
  if (out_ > -34. && uRoom.z > 1.) {
    vec2 fall = abs(px - uRoom.xy - vec2(1., -2.)) - uRoom.zw;
    float shade = exp(-max(0., length(max(fall, 0.))) / 3.2);
    vec3 desk = uDesk * (1. - .05 * (tooth - .5) - .10 * (g3.g - .5)) * (1. - .30 * shade);
    c = mix(c * (1. - .05 * smoothstep(-2.5, 0., out_)), desk, smoothstep(-.4, .4, out_));
    // at.x points out of the corner, at.y along the strip
    vec2 k = sign(px - uRoom.xy), at = px - (uRoom.xy + k * (uRoom.zw - uTape.y));
    at = vec2(at.x * k.x + at.y * k.y, at.x * k.x - at.y * k.y) * .7071;
    float torn = 1.6 * (texture(uGrain, vec2(at.x * .013 + k.x * .3, k.y * .37)).r - .5) + .8 * sin(at.x * 2.1),
        strip = max(abs(at.x) - uTape.z, abs(at.y) - uTape.x + torn), T = smoothstep(.5, -.5, strip);
    c = mix(c * (1. - .16 * smoothstep(4., 0., strip) * (1. - T)),
        mix(c, vec3(.875, .820, .655), .80) * (1. - .05 * (g2.r - .5) - .03 * sin(at.y * 1.7 + 6. * g3.g))
        * (1. + .05 * smoothstep(-1.6, -.4, strip)), T);
  }
  o = vec4(c, 1.);
}`;

// Two figures that belong to no song. measure() in shapes.js would find the last three numbers of each at every start of
// the page, so they stand here; a test measures them again.
// The open sheet of the whirlpool, before a song has given it a formula
export const OPEN = {
  ...{ kind: 0, p: 8, q: [2.35, -2.19, 0.36, 0.31], e: [0.15, 0, 0, 0], d: [0, 0, 0, 0] },
  ...{ ext: 0.9507907167211793, grow: 1.1865602420017356, first: 0 },
};
// and the skin that a sound moves while nobody knows its notes yet
export const SHEET = {
  ...{ kind: 4, p: 7, q: [0.236, 0.146, 0.09, 0.056], e: [2, 1, 2, 0], d: [0, 0, 0, 0] },
  ...{ ext: 1.0450011400000947, grow: 1.268468160650814, first: 0 },
};

// the tooth of the paper: r = fine grain, g = soft clouds, b = single fibres. One tile of 512 x 512 (a power of two:
// `& last` goes round the edge), used by the picture and by the page. Nothing is drawn before it is there, hence the
// plain loops. It is made in pieces: yield
export function* grain(size = 512) {
  const n = size * size,
    last = size - 1,
    rnd = (() => {
      let s = 1597;
      return () => (
        (s = (Math.imul(s ^ (s >>> 15), 2246822519) + 2654435769) | 0),
        ((s ^ (s >>> 13)) >>> 0) / 4294967296
      );
    })(),
    out = new Uint8Array(n * 4);
  // the average of 2r + 1 neighbours, along the rows and then down the columns. The sums move on point by point, so a
  // wide blur costs no more than a narrow one. Down the columns they move on all together, because memory is read
  // fastest from left to right
  const blur = (a, r) => {
    const b = new Float32Array(n),
      sums = new Float64Array(size),
      w = 2 * r + 1;
    for (let from = 0; from < n; from += size) {
      let e = 0;
      for (let k = -r; k <= r; k++) e += a[from + (k & last)];
      for (let i = 0; i < size; i++) {
        b[from + i] = e / w;
        e += a[from + ((i + r + 1) & last)] - a[from + ((i - r) & last)];
      }
    }
    for (let k = -r; k <= r; k++) for (let i = 0; i < size; i++) sums[i] += b[(k & last) * size + i];
    for (let l = 0; l < size; l++) {
      const from = l * size,
        comes = ((l + r + 1) & last) * size,
        goes = ((l - r) & last) * size;
      for (let i = 0; i < size; i++) {
        a[from + i] = sums[i] / w;
        sums[i] += b[comes + i] - b[goes + i];
      }
    }
    return a;
  };
  const even = (a) => {
    let m = 0,
      v = 0;
    for (let i = 0; i < n; i++) m += a[i];
    m /= n;
    for (let i = 0; i < n; i++) v += (a[i] - m) ** 2;
    v = Math.sqrt(v / n);
    for (let i = 0; i < n; i++) a[i] = Math.min(1, Math.max(0, 0.5 + ((a[i] - m) / v) * 0.21));
    return a;
  };
  const noise = () => {
    const a = new Float32Array(n);
    for (let i = 0; i < n; i++) a[i] = rnd();
    return a;
  };
  const a = blur(noise(), 1);
  yield;
  const b = blur(blur(noise(), 2), 2);
  yield;
  const fine = even(a.map((x, i) => x + 1.6 * b[i]));
  yield;
  const cloud = even(blur(blur(noise(), 13), 13)),
    hair = new Float32Array(n);
  yield;
  for (let i = 0; i < 90; i++) {
    let x = rnd() * size,
      y = rnd() * size,
      w = rnd() * 6.283;
    const len = 13 + rnd() * 34,
      k = 0.15 + 0.5 * rnd();
    for (let j = 0; j < len; j++) {
      x += Math.cos(w);
      y += Math.sin(w);
      w += (rnd() - 0.5) * 0.3;
      hair[((Math.round(y) + size * 4) % size) * size + ((Math.round(x) + size * 4) % size)] = k;
    }
  }
  for (let i = 0; i < n; i++) {
    out[i * 4] = fine[i] * 255;
    out[i * 4 + 1] = cloud[i] * 255;
    out[i * 4 + 2] = hair[i] * 255;
    out[i * 4 + 3] = 255;
  }
  return { size, data: out };
}

const soft = (t) => {
  t = Math.min(1, Math.max(0, t));
  return t * t * (3 - 2 * t);
};
export const PAPER = {
  paper: [0.951, 0.946, 0.922],
  desk: [0.665, 0.712, 0.64],
  lead: [0.2, 0.205, 0.225],
  ink: [0.078, 0.12, 0.225],
  wet: [0.75, 0.13, 0.11],
  blue: [0.33, 0.56, 0.78],
};
export const MARKS = { points: 89, max: 1597 };
// Pigments: every one as light and as strong as the others, only the hue changes. A song has 16 of them, neighbours
// on the colour circle: from (0) to (15)
const lch = (L, C, h) => {
  h *= Math.PI / 180;
  const a = C * Math.cos(h),
    b = C * Math.sin(h),
    l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3,
    m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3,
    s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((x) => {
    x = Math.min(1, Math.max(0, x));
    return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
  });
};
export const pigments = (from, to) =>
    Array.from({ length: 16 }, (_, i) => lch(0.7, 0.125, from + ((to - from) * i) / 15)).flat(),
  wetInk = (h) => lch(0.5, 0.16, h),
  tint = (h, L = 0.7, C = 0.125) => `oklch(${L} ${C} ${(((h % 360) + 360) % 360).toFixed(1)})`;
const BLUES = pigments(215, 265);

// breath(ms): waits so long, and lets the browser do something else meanwhile
export async function createFlower(canvas, breath, { points = 121393 } = {}) {
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: false,
    powerPreference: 'high-performance',
  });
  if (!gl) return null;
  const float = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float');
  gl.getExtension('EXT_float_blend');
  // The graphics chip gets all its programs at once and translates them while the page goes on. Whoever asks for one
  // too early waits until it is ready, so most browsers have a way to look first whether it is
  const done = gl.getExtension('KHR_parallel_shader_compile')?.COMPLETION_STATUS_KHR,
    [draw, small, blur, final] = [
      [VERT, DOT],
      [QUAD, SMALL],
      [QUAD, BLUR],
      [QUAD, FINAL],
    ].map((sources) => {
      const p = gl.createProgram(),
        shaders = sources.map((src, i) => {
          const s = gl.createShader(i ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER);
          gl.shaderSource(s, src);
          gl.compileShader(s);
          gl.attachShader(p, s);
          return s;
        });
      gl.linkProgram(p);
      return { p, u: {}, shaders };
    }),
    pieces = grain();
  let tile = pieces.next();
  for (; !tile.done; tile = pieces.next()) await breath(0);
  tile = tile.value;
  for (const { p, u, shaders } of [draw, small, blur, final]) {
    while (done && !gl.isContextLost() && !gl.getProgramParameter(p, done)) await breath(20);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS))
      throw new Error(shaders.map((s) => gl.getShaderInfoLog(s)).join('') || gl.getProgramInfoLog(p));
    for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) {
      const a = gl.getActiveUniform(p, i);
      u[a.name] = gl.getUniformLocation(p, a.name);
    }
  }
  gl.bindVertexArray(gl.createVertexArray());
  const target = () => ({ tex: gl.createTexture(), fb: gl.createFramebuffer(), w: 0, h: 0 });
  const size = (t, w, h) => {
    w = Math.max(2, Math.round(w));
    h = Math.max(2, Math.round(h));
    if (t.w === w && t.h === h) return;
    t.w = w;
    t.h = h;
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    float
      ? gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null)
      : gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const [k, v] of [
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
      [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    ])
      gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
  };
  const sheet = target(),
    s1 = target(),
    s2 = target(),
    w1 = target(),
    w2 = target(),
    w3 = target(),
    depthTex = gl.createTexture();
  let dw = 0,
    dh = 0;
  const data = (w, h) => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, w, h, 0, gl.RGBA, gl.FLOAT, null);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
    return t;
  };
  const ringTex = data(256, 1),
    markTex = data(MARKS.points, MARKS.max),
    planTex = data(256, 6),
    none = new Float32Array(32),
    noTone = new Float32Array(240),
    grainTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, grainTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, tile.size, tile.size, 0, gl.RGBA, gl.UNSIGNED_BYTE, tile.data);
  for (const [k, v] of [
    [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
    [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
    [gl.TEXTURE_WRAP_S, gl.REPEAT],
    [gl.TEXTURE_WRAP_T, gl.REPEAT],
  ])
    gl.texParameteri(gl.TEXTURE_2D, k, v);

  return {
    gl,
    rings: new Float32Array(1024),
    points,
    tile,
    setPlan(plan) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, planTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 6, gl.RGBA, gl.FLOAT, plan);
    },
    setMarks(marks) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, markTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, MARKS.points, MARKS.max, gl.RGBA, gl.FLOAT, marks);
    },
    render(s, layers = [s]) {
      const W = canvas.width,
        H = canvas.height,
        unit = s.unit ?? Math.min(W, H),
        dpr = s.dpr ?? 2,
        u = draw.u,
        f1 = (k, v) => gl.uniform1f(u[k], v),
        Q = 1;
      size(sheet, W, H);
      size(s1, W / 4, H / 4);
      size(s2, W / 4, H / 4);
      size(w1, W / Q, H / Q);
      size(w2, W / 2, H / 2);
      size(w3, W / 2, H / 2);
      if (dw !== w1.w || dh !== w1.h) {
        dw = w1.w;
        dh = w1.h;
        gl.bindTexture(gl.TEXTURE_2D, depthTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, dw, dh, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
        for (const [k, v] of [
          [gl.TEXTURE_MIN_FILTER, gl.NEAREST],
          [gl.TEXTURE_MAG_FILTER, gl.NEAREST],
          [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
          [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
        ])
          gl.texParameteri(gl.TEXTURE_2D, k, v);
        gl.bindFramebuffer(gl.FRAMEBUFFER, w1.fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depthTex, 0);
      }
      gl.useProgram(draw.p);
      gl.clearColor(0, 0, 0, 0);
      for (const t of [w1, sheet]) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
        gl.viewport(0, 0, t.w, t.h);
        gl.clear(gl.COLOR_BUFFER_BIT | (t === w1 ? gl.DEPTH_BUFFER_BIT : 0));
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, ringTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 1, gl.RGBA, gl.FLOAT, this.rings);
      gl.uniform1i(u.uRings, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, markTex);
      gl.uniform1i(u.uMarks, 1);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, planTex);
      gl.uniform1i(u.uPlan, 2);
      gl.uniform2f(u.uAspect, unit / W, unit / H);
      f1('uTime', s.time ?? 0);
      f1('uHand8', s.still ? 0 : Math.floor((s.time ?? 0) * 8) % 3);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      // the rings on the paper: a = { weave, now, sec, p, r0, far, x, y, tilt, gain, kick, ends, fades }. fill: the paint,
      // else lines and pearls
      const lace = s.lace && s.lace.gain > 0.01 ? rosettes(s.lace.weave, s.lace.now, s.lace) : null,
        rings_ = (fill) => {
          const a = s.lace,
            n = 2 * Math.round(Math.max(240, Math.min(720, unit * 0.45)) / 2 / a.p) * a.p + 1;
          gl.uniform4fv(u['uRing[0]'], lace.data);
          gl.uniform2f(u.uP, a.p, a.p);
          gl.uniform2f(u.uCenter, a.x ?? 0, a.y ?? 0);
          f1('uSize', 1);
          f1('uTilt', a.tilt ?? 0);
          f1('uDist', 3.2);
          f1('uPx', dpr * 1.05 * Math.min(1, Math.max(0.6, unit / dpr / 700)));
          f1('uPixel', 2 / unit);
          f1('uGain', a.gain);
          f1('uPxl', dpr);
          gl.uniform2f(u.uEnds, a.ends ?? -9, a.fades ?? 1);
          gl.uniform2f(u.uSheet, W, H);
          gl.uniform2i(u.uLines, 1, n);
          if (fill) {
            gl.uniform1i(u.uKind, 8);
            gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 2 * n, lace.count * STRANDS);
            return;
          }
          gl.uniform1i(u.uKind, 7);
          gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 2 * n, lace.count * (STRANDS + 1));
          gl.uniform1i(u.uKind, 9);
          gl.drawArraysInstanced(gl.POINTS, 0, PEARLS * 2 * a.p, lace.count);
        };
      if (lace?.count) {
        gl.activeTexture(gl.TEXTURE3);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.activeTexture(gl.TEXTURE4);
        gl.bindTexture(gl.TEXTURE_2D, grainTex);
        gl.uniform1i(u.uDepth, 3);
        gl.uniform1i(u.uGrain, 4);
        gl.bindFramebuffer(gl.FRAMEBUFFER, w1.fb);
        gl.viewport(0, 0, w1.w, w1.h);
        rings_(true);
      }
      for (const pass of [0, 1])
        for (const y of layers) {
          const l = y === s ? s : { ...s, ...y },
            a = l.figure ?? OPEN,
            b = l.next ?? a,
            n = Math.round(this.points * (l.share ?? 1));
          if (n < 1 || (l.gain ?? 1) <= 0.002) continue;
          // a ribbon that runs round several times needs more lines
          const wind = Math.max(a.kind === 2 ? a.e[0] : 1, b.kind === 2 ? b.e[0] : 1),
            K = (l.lines ?? [89, 21])[1],
            M = Math.min(256, Math.round((l.lines ?? [89, 21])[0] * (1 + 0.62 * (wind - 1))));
          gl.uniform2i(u.uKinds, a.kind, b.kind);
          for (const [k, x] of [
            ['uQ[0]', 'q'],
            ['uE[0]', 'e'],
            ['uD[0]', 'd'],
          ])
            gl.uniform4fv(u[k], [...a[x], ...b[x]]);
          gl.uniform2f(u.uExt, a.ext, b.ext);
          gl.uniform2f(u.uP, a.p, b.p);
          f1('uMix', l.mix ?? 0);
          gl.uniform2f(u.uCenter, l.x ?? 0, l.y ?? 0);
          gl.uniform4f(u.uForm, ...(l.form ?? [0, 0, 0]), 0);
          f1('uFlow', (l.flow ?? 0) % 1);
          f1('uSpin', l.spin ?? 0);
          f1('uFold', l.fold ?? 0);
          f1('uOpen', l.open ?? 1);
          f1('uWhirl', l.whirl ?? 0);
          f1('uDeep', l.deep ?? 1);
          f1('uTurn', l.turn ?? 0);
          f1('uDraw', l.draw ?? 1);
          f1('uSound', l.sound ?? 0);
          f1('uCup', l.cup ?? 0.5);
          f1('uPool', (l.pool ?? 0) * (1 - soft(l.fold ?? 0)));
          f1('uPigment', l.pigment ?? 0);
          f1('uCount', (l.count ?? 0) * (1 - (l.whirl ?? 0) * (1 - soft(l.fold ?? 0))));
          f1('uShift', l.shift ?? 0);
          gl.uniform2fv(u['uPetal[0]'], l.petals ?? none);
          gl.uniform4fv(u['uTone[0]'], l.tones ?? noTone);
          const flat = 1 - (l.open ?? 1) * (1 - (l.whirl ?? 0) * (1 - soft(l.fold ?? 0))),
            Z = l.size ?? 0.8,
            grow = a.grow + (b.grow - a.grow) * (l.mix ?? 0);
          f1('uSize', Z / (flat + (1 - flat) * grow));
          f1('uTilt', l.tilt ?? 0);
          f1('uYaw', l.yaw ?? 0);
          f1('uDist', l.dist ?? 3.2);
          f1('uHole', l.hole ?? 0);
          let tr = 0,
            ta = 0,
            tk = 0;
          const hand = s.hand;
          if (hand?.k > 0.003) {
            const w = l.turn ?? 0,
              X = ((hand.x - (l.x ?? 0)) * W) / unit / Z,
              Y = ((hand.y - (l.y ?? 0)) * H) / unit / Z / Math.max(0.35, Math.cos(l.tilt ?? 0)),
              x = X * Math.cos(w) + Y * Math.sin(w),
              yy = Y * Math.cos(w) - X * Math.sin(w),
              seg = (2 * Math.PI) / a.p,
              an = Math.atan2(-x, yy);
            tr = Math.hypot(x, yy);
            ta = Math.abs(an - Math.round(an / seg) * seg);
            tk = hand.k * soft((1.6 - tr) / 0.4);
          }
          gl.uniform3f(u.uTouch, tr, ta, tk);
          gl.uniform3f(u.uHand, ((hand?.x ?? 0) * W) / unit, ((hand?.y ?? 0) * H) / unit, hand?.k ?? 0);
          const px = (l.pen ?? 1) * dpr * 1.05,
            R = (Z * unit) / 2; // R: radius of the figure in pixels
          f1('uShake', ((l.shake ?? 1) * dpr) / (unit / 2));
          f1('uPixel', 2 / unit);
          gl.uniform1i(u.uBars, s.bars ?? 89);
          const flatNow = l.form?.some((x) => x > 0.3);
          gl.activeTexture(gl.TEXTURE3);
          gl.bindTexture(gl.TEXTURE_2D, pass ? depthTex : null);
          gl.uniform1i(u.uDepth, 3);
          gl.activeTexture(gl.TEXTURE4);
          gl.bindTexture(gl.TEXTURE_2D, grainTex);
          gl.uniform1i(u.uGrain, 4);
          f1('uPxl', dpr);
          f1('uTone1', (l.tone ?? 1) * (l.gain ?? 1));
          gl.uniform2f(u.uSheet, W, H);
          f1('uHidden', pass ? (l.hidden ?? 0.92) : 0);
          // 1. the sheet itself: shadow, colour and depth, in a smaller picture
          if (!pass) {
            if (flatNow || l.flat) continue;
            const p = Math.max(a.p, b.p),
              A = p * 2 * Math.max(1, Math.round(((l.mesh ?? 1) * wind * Math.min(1, 0.35 + R / 500) * 144) / p)),
              B = Math.round((l.mesh ?? 1) * Math.min(1, 0.35 + R / 500) * 89);
            gl.bindFramebuffer(gl.FRAMEBUFFER, w1.fb);
            gl.viewport(0, 0, w1.w, w1.h);
            gl.uniform1i(u.uKind, 3);
            gl.uniform2i(u.uLines, B, A);
            f1('uPx', 1);
            f1('uGain', (l.tone ?? 1) * (l.gain ?? 1));
            gl.disable(gl.BLEND);
            gl.enable(gl.DEPTH_TEST);
            gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 2 * (A + 1), B);
            gl.disable(gl.DEPTH_TEST);
            gl.enable(gl.BLEND);
            continue;
          }
          // 2. the lines
          gl.bindFramebuffer(gl.FRAMEBUFFER, sheet.fb);
          gl.viewport(0, 0, W, H);
          f1('uPx', px);
          const ribbon = (kind, lines, steps, gain) => {
              gl.uniform1i(u.uKind, kind);
              gl.uniform2i(u.uLines, lines, steps);
              f1('uGain', (l.gain ?? 1) * gain);
              gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 2 * steps, lines);
            },
            fine = Math.min(1, Math.max(0.2, R / 340)) * (l.smooth ?? 1);
          ribbon(0, M, Math.round(233 * fine), 0.62);
          ribbon(1, K, Math.round(987 * fine * Math.min(3, wind)), 0.62);
          // 3. the tones
          if (l.tones && l.inked) ribbon(2, l.inked, Math.round(987 * fine * Math.min(3, wind)), 1);
          // 4. seeds as dots of ink
          if (l.dots) {
            gl.uniform1i(u.uKind, 6);
            f1('uN', l.dots);
            f1('uPx', dpr * (l.dot ?? 3));
            f1('uGain', l.gain ?? 1);
            gl.drawArrays(gl.POINTS, 0, l.dots);
          }
        }
      if (lace?.count) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, sheet.fb);
        gl.viewport(0, 0, W, H);
        gl.activeTexture(gl.TEXTURE3);
        gl.bindTexture(gl.TEXTURE_2D, depthTex);
        gl.uniform1i(u.uDepth, 3);
        f1('uHidden', 1);
        rings_(false);
      }
      // 5. the marks of the hand: notes, letters, axes, measures; each group with a place, a size and a degree of
      // completion of its own
      gl.bindFramebuffer(gl.FRAMEBUFFER, sheet.fb);
      gl.viewport(0, 0, W, H);
      gl.uniform1i(u.uKind, 5);
      f1('uPixel', 2 / unit);
      for (const g of s.marks ?? [])
        if (g.count && (g.gain ?? 1) > 0.004 && (g.write ?? 1) > 0) {
          gl.uniform1i(u.uFirst, g.first);
          gl.uniform2i(u.uLines, g.count, MARKS.points);
          f1('uWrite', g.write ?? 1);
          f1('uTwist', g.turn ?? 0);
          f1('uTilt', g.tilt ?? 0);
          f1('uDist', g.dist ?? 3.2);
          f1('uGain', g.gain ?? 1);
          f1('uSize', g.size ?? 1);
          f1('uPx', dpr);
          f1('uShake', dpr / (unit / 2));
          gl.uniform2f(u.uCenter, g.x ?? 0, g.y ?? 0);
          gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 2 * MARKS.points, g.count);
        }
      gl.disable(gl.BLEND);
      gl.activeTexture(gl.TEXTURE0);
      const pass = (prog, from, to, x, y) => {
        gl.useProgram(prog.p);
        gl.uniform1i(prog.u.uTex, 0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, to.fb);
        gl.viewport(0, 0, to.w, to.h);
        gl.bindTexture(gl.TEXTURE_2D, from.tex);
        gl.uniform2f(prog.u.uDir, x / from.w, y / from.h);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      };
      pass(small, sheet, s1, 1, 1);
      pass(blur, s1, s2, 1, 0);
      pass(blur, s2, s1, 0, 1);
      pass(small, w1, w3, 0.7, 0.7);
      pass(blur, w3, w2, dpr * 0.6, 0);
      pass(blur, w2, w3, 0, dpr * 0.6);
      gl.useProgram(final.p);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, W, H);
      [sheet.tex, s1.tex, w3.tex, grainTex, depthTex].forEach((t, i) => {
        gl.activeTexture(gl.TEXTURE0 + i);
        gl.bindTexture(gl.TEXTURE_2D, t);
      });
      ['uTex', 'uSmear', 'uWash', 'uGrain', 'uDepth'].forEach((k, i) => gl.uniform1i(final.u[k], i));
      gl.uniform2f(final.u.uStep, (0.55 * dpr) / w1.w, (0.55 * dpr) / w1.h);
      gl.uniform2f(
        final.u.uScale,
        ((1 / tile.size) * 2) / Math.max(1.5, dpr),
        ((1 / tile.size) * 2) / Math.max(1.5, dpr),
      );
      gl.uniform1f(final.u.uDim, s.dim ?? 1);
      gl.uniform1f(final.u.uEdge, s.edge ?? 0.8);
      gl.uniform1f(final.u.uPxl, dpr);
      gl.uniform1f(final.u.uShift, s.shift ?? 0);
      gl.uniform4f(final.u.uRoom, ...(s.room ?? [0, 0, 0, 0]));
      gl.uniform3f(final.u.uTape, ...(s.tape ?? [34, 3, 9]));
      for (const [k, x] of Object.entries({
        uPaper: s.paper ?? PAPER.paper,
        uLead: s.lead ?? PAPER.lead,
        uInk: s.inkColour ?? PAPER.ink,
        uWet: s.wetColour ?? PAPER.wet,
        uBlue: s.blue ?? PAPER.blue,
        uDesk: s.desk ?? PAPER.desk,
        'uPigments[0]': s.pigments ?? BLUES,
      }))
        gl.uniform3fv(final.u[k], x);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
  };
}
