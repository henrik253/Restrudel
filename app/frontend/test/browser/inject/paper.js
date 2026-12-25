// For the runs of the paper page (/sketch.html): short names for what the steps
// ask, and the drawing in its smallest form, so that a machine without a
// graphics chip has time left for the page.
window.paper = {
  step: () => document.querySelector('#bench')?.dataset.step, // home, pick, fold or play
  stage: () => document.querySelector('main')?.dataset.stage,
  /** Can one read this on the page right now? */
  says: (text) => document.body.innerText.includes(text),
  /** Is this button there, and does it work? */
  can: (selector) => {
    const button = document.querySelector(selector);
    return button?.disabled === false && button.getClientRects().length > 0;
  },
  code: () => (document.querySelector('.sheet.typed .cm-content') ?? document.querySelector('.sheet pre')).innerText,
  /** Drops a file on the page: a tone of so many seconds, or, with 0, something that is no sound. */
  drop: (name, seconds) => {
    const rate = 22050;
    const samples = Int16Array.from({ length: seconds * rate }, (_, i) => 9000 * Math.sin((i / rate) * 2 * Math.PI * 440));
    const head = new DataView(new ArrayBuffer(44));
    const text = (at, s) => [...s].forEach((c, i) => head.setUint8(at + i, c.charCodeAt(0)));
    text(0, 'RIFF');
    head.setUint32(4, 36 + samples.byteLength, true);
    text(8, 'WAVEfmt ');
    head.setUint32(16, 16, true);
    [1, 1].forEach((x, i) => head.setUint16(20 + 2 * i, x, true)); // PCM, one channel
    head.setUint32(24, rate, true);
    head.setUint32(28, 2 * rate, true);
    [2, 16].forEach((x, i) => head.setUint16(32 + 2 * i, x, true));
    text(36, 'data');
    head.setUint32(40, samples.byteLength, true);
    const carried = new DataTransfer();
    carried.items.add(new File(seconds ? [head, samples] : ['a letter, not a song'], name));
    dispatchEvent(new DragEvent('drop', { dataTransfer: carried, cancelable: true }));
  },
};
/** From now on the browser needs so many milliseconds more to read a file. */
let slower = 0;
window.paper.readsSlower = (ms) => { slower = ms; };
const { decodeAudioData } = BaseAudioContext.prototype;
BaseAudioContext.prototype.decodeAudioData = async function decode(bytes) {
  await new Promise((go) => setTimeout(go, slower));
  return decodeAudioData.call(this, bytes);
};
const small = setInterval(() => {
  if (!window.sketch) return;
  clearInterval(small);
  window.sketch.fix(0);
}, 50);
