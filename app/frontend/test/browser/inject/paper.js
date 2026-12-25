// For the runs of the paper page (/sketch.html): short names for what the steps
// ask, and the drawing in its smallest form, so that a machine without a
// graphics chip has time left for the page.
window.paper = {
  step: () => document.querySelector('#bench')?.dataset.step, // home, pick, fold or play
  stage: () => document.querySelector('main')?.dataset.stage,
  /** Can one read this on the page right now? */
  says: (text) => document.body.innerText.includes(text),
  can: (selector) => document.querySelector(selector)?.disabled === false,
  code: () => (document.querySelector('.sheet.typed .cm-content') ?? document.querySelector('.sheet pre')).innerText,
};
const small = setInterval(() => {
  if (!window.sketch) return;
  clearInterval(small);
  window.sketch.fix(0);
}, 50);
