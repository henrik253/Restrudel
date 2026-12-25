// Put in front of the page's own script: reading a song takes three seconds
// longer, like a long one on a weak phone. After a reload the code is back then,
// and the waveform with the marked part is not there yet.
const { decodeAudioData } = BaseAudioContext.prototype;
BaseAudioContext.prototype.decodeAudioData = async function slowly(...args) {
  await new Promise((r) => setTimeout(r, 3000));
  return decodeAudioData.apply(this, args);
};
