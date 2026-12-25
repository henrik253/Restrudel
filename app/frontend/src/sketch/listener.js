// listener.js: a converter that needs no server. The small listener of hear.js writes down what
// it hears, in the visitor's browser. It is far less exact than the model on the Restrudel
// server, but good enough to try the page with a song of one's own.
import { markedIn } from '../examples.ts';
import { hear } from './hear.js';
import { writeCode } from './write.js';

const IDLE = {
  connected: true,
  file: null,
  sending: null,
  working: false,
  part: null,
  marked: null,
  step: null,
  said: null,
  problem: null,
  piece: null,
  stage: 'idle',
  job: '',
};
const NOTHING = { text: 'No clear notes in this part. Try another one.' };
const listeners = [];
let state = IDLE;
let jobs = 0; // counts up with every conversion, and whenever one is given up

const set = (part) => {
  state = { ...state, ...part };
  for (const tell of listeners) tell();
};
const over = (part) => set({ working: false, step: null, stage: state.piece ? 'result' : 'loaded', ...part });

function oneChannel(sound) {
  const left = sound.getChannelData(0);
  if (sound.numberOfChannels < 2) return left;
  const right = sound.getChannelData(1);
  return left.map((x, i) => (x + right[i]) / 2);
}

/** Keeps to the interface in converter.ts. */
export const listener = {
  about:
    'This page runs without the Restrudel server. A song you choose stays in this browser: ' +
    'a small listener in the page writes down what it hears. The finished site asks a much better one, ' +
    'on the Restrudel server.',
  shortest: 3,
  longest: 10,
  getState: () => state,
  subscribe(tell) {
    listeners.push(tell);
  },
  open() {},
  pick(file, known) {
    jobs++;
    set({ ...IDLE, file, marked: markedIn(known), stage: 'loaded' });
  },
  async forget() {
    jobs++;
    set(IDLE);
  },
  stop() {
    jobs++;
    over({});
  },
  async convert(part, sound) {
    const job = ++jobs;
    set({ working: true, part, step: 0, problem: null, stage: 'cutting', job: String(job) });
    await new Promise((go) => setTimeout(go, 900)); // the sheet has just begun to move
    if (job !== jobs) return;
    set({ step: 1, stage: 'transcribing' });
    try {
      const score = await hear(oneChannel(sound), sound.sampleRate, { from: part.start, to: part.end });
      if (job !== jobs) return;
      if (!(score.trust > 0.02)) {
        over({ problem: { ...NOTHING } });
        return;
      }
      const id = `here${job}`;
      const written = writeCode({ ...score, id });
      // The loop is a whole number of bars and begins at the first beat, so it is
      // not quite the marked part.
      const start = part.start + score.offset;
      const end = start + (written.bars * written.beat * 60) / written.bpm;
      const piece = { id, part: { start, end }, drawn: written, heard: written, code: written.code, written };
      over({ stage: 'result', piece });
    } catch (e) {
      console.error(e);
      if (job === jobs) over({ problem: { ...NOTHING } });
    }
  },
};
