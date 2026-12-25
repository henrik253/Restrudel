// speed.js: slower and faster, the two buttons beside Play. One tap is one beat a minute. Whoever
// keeps the finger there goes on, and after a moment quicker.
const HOLDS = 420, // that long a press is still a tap
  STEP = 110,
  QUICK = 45,
  MANY = 10;

/** step: gets 1 or -1, for every beat. */
export function createSpeed(step) {
  const buttons = [
    [document.getElementById('slower'), -1],
    [document.getElementById('faster'), 1],
  ];
  for (const [button, by] of buttons) {
    let timer = 0,
      steps = 0,
      last = -Infinity;
    const on = () => {
      last = performance.now();
      step(by);
      timer = setTimeout(on, ++steps < MANY ? STEP : QUICK);
    };
    const end = () => clearTimeout(timer);
    button.addEventListener('pointerdown', (e) => {
      end();
      if (e.button !== 0) return;
      steps = 0;
      timer = setTimeout(on, HOLDS);
    });
    for (const kind of ['pointerup', 'pointercancel', 'pointerleave', 'blur']) button.addEventListener(kind, end);
    // a finger that stays opens a menu on a phone
    button.addEventListener('contextmenu', (e) => e.preventDefault());
    button.addEventListener('click', () => {
      end();
      // the end of a long press is no tap
      if (performance.now() - last > 2 * STEP) step(by);
    });
  }
}
