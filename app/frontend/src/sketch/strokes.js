// strokes.js: strokes of a pen behind the text. The highlighter runs over what is different in the
// code, stands there for a few seconds and fades. The same shows the piece that a visitor has marked:
// a phone takes its own mark away as soon as the keyboard comes.
//
// The strokes lie inside the box that scrolls, so they move with the text. A line that is broken gets
// one stroke for each of its rows, as a hand would draw them.
const SPEED = 0.8, // pixels in a millisecond
  LONGEST = 1300, // that long at most until all of them are drawn
  STANDS = 5000,
  FADES = 1600;

/** One place for every row of the text that this range covers. */
function rowsOf(range) {
  const rows = [];
  for (const { left, right, top, bottom, height } of range.getClientRects()) {
    if (right - left < 1) continue;
    const row = rows.find((r) => Math.min(r.bottom, bottom) - Math.max(r.top, top) > height / 2);
    if (!row) rows.push({ left, right, top, bottom });
    else {
      row.left = Math.min(row.left, left);
      row.right = Math.max(row.right, right);
      row.top = Math.min(row.top, top);
      row.bottom = Math.max(row.bottom, bottom);
    }
  }
  return rows;
}

/** kind: the class that says how the pen looks. stays: these strokes do not go by themselves. */
export function createStrokes(kind, { stays = false } = {}) {
  const layer = document.createElement('div');
  layer.className = `strokes ${kind}`;
  layer.setAttribute('aria-hidden', 'true');
  let timer = 0,
    fade = null,
    home = null; // the box they are drawn in

  function clear() {
    clearTimeout(timer);
    fade?.cancel(); // left as it is, it would keep the next strokes out of sight as well
    fade = null;
    layer.remove();
    layer.replaceChildren();
  }

  /** Draws behind these ranges of text. still: without movement. Returns where the first stroke is, in the box. */
  function draw(box, ranges, still) {
    clear();
    const frame = box.getBoundingClientRect(),
      rows = ranges.flatMap(rowsOf);
    if (!rows.length) return null;
    const long = rows.reduce((sum, r) => sum + r.right - r.left, 0),
      slow = Math.min(1 / SPEED, LONGEST / long);
    let at = 0;
    for (const r of rows) {
      const stroke = document.createElement('span'),
        wide = r.right - r.left;
      stroke.style.cssText =
        `left:${r.left - frame.left - box.clientLeft + box.scrollLeft - 3}px;` +
        `top:${r.top - frame.top - box.clientTop + box.scrollTop}px;width:${wide + 6}px;height:${r.bottom - r.top}px`;
      layer.append(stroke);
      if (!still && !stays)
        stroke.animate(
          { clipPath: ['inset(-3px 100% -3px -3px)', 'inset(-3px -3px -3px -3px)'] },
          { delay: at, duration: Math.max(60, wide * slow), fill: 'backwards' },
        );
      at += wide * slow;
    }
    home = box;
    box.append(layer);
    if (stays) return parseFloat(layer.firstChild.style.top);
    if (still) timer = setTimeout(clear, STANDS);
    else {
      fade = layer.animate({ opacity: [1, 0] }, { delay: STANDS + at, duration: FADES, fill: 'forwards' });
      fade.onfinish = clear;
    }
    return parseFloat(layer.firstChild.style.top);
  }

  return {
    clear,
    draw,
    /** The text in this box has been written anew, and is the same: the strokes that were there belong there again. */
    back: (box) => box === home && layer.childNodes.length > 0 && box.append(layer),
    get shown() {
      return layer.childNodes.length;
    },
  };
}
