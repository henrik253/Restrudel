// tape.js: runs beside the page, in the thread of the sound, and hands over what the microphone hears in pieces of one
// size. microphone.ts loads it, and nothing may be imported here. It gives no sound of its own.
/* global AudioWorkletProcessor, registerProcessor */
class Tape extends AudioWorkletProcessor {
  constructor({ processorOptions: { size } }) {
    super();
    this.piece = new Float32Array(size);
    this.at = 0;
  }

  process([[heard]]) {
    if (!heard) return true;
    for (let from = 0; from < heard.length;) {
      const part = heard.subarray(from, from + this.piece.length - this.at);
      this.piece.set(part, this.at);
      this.at += part.length;
      from += part.length;
      if (this.at === this.piece.length) {
        this.port.postMessage(this.piece.slice());
        this.at = 0;
      }
    }
    return true;
  }
}

registerProcessor('tape', Tape);
