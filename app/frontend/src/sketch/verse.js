// verse.js: a finished code as the page shows it, note by note. The page needs this from the start; write.js, which
// writes the code, only comes with the library.
//
//   parts(song)   cuts the code into pieces and makes the small changes "Faster", "Backwards" and "Synth"
//   poem(song)    the same pieces line by line, for the large view of the whole sheet
//   digits(x)     a number as short as in a code: .5
export const digits = (x, n = 2) => String(+x.toFixed(n)).replace(/^0\./, '.');

// The code in pieces, for the page: [text, number of the spot or -1, true if a small change made it]. song: a score
// with code, and the switches fast, back and synth of music.js.
export function parts({ code, spots, turns = [code.length], fast, back, synth, lines }) {
  const out = [],
    cuts = [];
  let at = 0;
  for (let i = 0; i < spots.length; i += 2)
    cuts.push([spots[i], spots[i + 1], [code.slice(spots[i], spots[i + 1]), i / 2]]);
  if (fast) {
    const [, tempo] = /^setcpm\(([\d.]+)/.exec(code);
    cuts.push([7, 7 + tempo.length, [digits(tempo * 1.5), -1, true]]);
  }
  if (synth)
    for (const m of code.matchAll(lines ? /(?<=\.sound\()"\w+"\)/g : /"piano"\)/g))
      cuts.push([m.index, m.index + m[0].length, ['"sawtooth"', -1, true], [')', -1], ['.lpf(1500)', -1, true]]);
  if (back)
    for (const t of turns) cuts.push([t, t, ...(t === code.length ? [['\n  ', -1]] : []), ['.rev()', -1, true]]);
  for (const [from, to, ...texts] of cuts.sort((a, b) => a[0] - b[0] || a[1] - b[1])) {
    if (from > at) out.push([code.slice(at, from), -1]);
    out.push(...texts);
    at = to;
  }
  if (at < code.length) out.push([code.slice(at), -1]);
  return out;
}

// poem(song): the same pieces line by line, without indentation and empty lines, for the large view of the whole sheet.
// The converter writes several bars on one line. Such a line is broken at the end of every bar, and a bar that is
// still too long at a gap.
const ROW = 38;
const signs = (line) => line.reduce((n, [text]) => n + text.length, 0);

export function poem(s) {
  const lines = [[]];
  for (const [text, ...rest] of parts(s))
    text.split('\n').forEach((x, k) => {
      if (k) lines.push([]);
      if (!lines.at(-1).length) x = x.trimStart();
      if (x) lines.at(-1).push([x, ...rest]);
    });
  return lines.flatMap((line) => (signs(line) > ROW ? broken(line) : [line])).filter((line) => line.length);
}

function broken(line) {
  const words = [[]];
  let depth = 0; // a word ends at a gap, or before the next function in a chain
  for (const [text, i, changed] of line) {
    const bits = i < 0 && !changed ? text.split(/(?<= )|(?<=\))(?=\.)/) : [text];
    bits.forEach((x, k) => {
      if (k) words.push([]);
      words.at(-1).push([x, i, changed]);
      if (i < 0) depth += x.split('[').length - x.split(']').length;
      if (x.endsWith(' ')) {
        words.at(-1).bar = !depth && x.includes(']');
        words.push([]);
      }
    });
  }
  const out = [];
  let ends = true;
  for (const w of words.filter((x) => x.length)) {
    if (ends || signs(out.at(-1)) + signs(w) > ROW) out.push([]);
    out.at(-1).push(...w);
    ends = !!w.bar;
  }
  return out;
}
