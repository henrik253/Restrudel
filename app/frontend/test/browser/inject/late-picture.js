// A machine that takes very long to draw: the page gets no picture before late.draws(). What does it answer until then?
// late.ink() says afterwards how many of a hundred dots are darker than the paper; 0: the sheet is empty.
// late.loses() takes the memory of the graphics chip away, as a phone does with many tabs, late.returns() gives it back;
// late.filled() says then how many of its tables have been written again.
// sessionStorage.nochip: a browser that has none
window.late = (() => {
  const next = window.requestAnimationFrame.bind(window),
    { getContext } = HTMLCanvasElement.prototype,
    { texSubImage2D } = WebGL2RenderingContext.prototype,
    held = [],
    tables = new Set(),
    small = new OffscreenCanvas(60, 120).getContext('2d', { willReadFrequently: true });
  let open = false,
    chip = null,
    ink = 0;

  // the browser empties the sheet after it has shown it, so one has to look right after the page has drawn
  const look = () => {
    if (ink) return;
    small.drawImage(document.querySelector('#light'), 0, 0, 60, 120);
    const { data } = small.getImageData(0, 0, 60, 120),
      light = Array.from({ length: 7200 }, (_, i) => data[4 * i + 1]),
      paper = [...light].sort((a, b) => a - b)[3600];
    ink = Math.round((100 * light.filter((l) => l < paper - 8).length) / light.length);
  };
  const draw = (f) =>
    next((t) => {
      f(t);
      look();
    });
  window.requestAnimationFrame = (f) => (open ? draw(f) : held.push(f));
  HTMLCanvasElement.prototype.getContext = function context(kind, ...rest) {
    if (kind !== 'webgl2') return getContext.call(this, kind, ...rest);
    if (sessionStorage.nochip) return null;
    const gl = getContext.call(this, kind, ...rest);
    chip = gl?.getExtension('WEBGL_lose_context') ?? null;
    return gl;
  };
  WebGL2RenderingContext.prototype.texSubImage2D = function fill(...table) {
    tables.add(`${table[4]} x ${table[5]}`);
    texSubImage2D.apply(this, table);
  };
  return {
    held: () => held.length,
    draws() {
      open = true;
      held.splice(0).forEach(draw);
    },
    ink: () => ink,
    filled: () => tables.size,
    loses: () => chip.loseContext(),
    returns() {
      ink = 0;
      tables.clear();
      chip.restoreContext();
    },
  };
})();
