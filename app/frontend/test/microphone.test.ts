// The microphone (src/sketch/microphone.ts): above all, that it is closed again
// however a listening ends. The browser is a small one of our own: it opens a
// stream with two tracks and says what became of them.
//
// Run: cd app/frontend && npm test
import assert from 'node:assert/strict';
import { beforeEach, describe, it, mock } from 'node:test';
import {
  type Answer, asFile, BEATS, createMicrophone, isQuiet, LEAST, LISTENS, loudest, type World,
} from '../src/sketch/microphone.ts';

const RATE = 48000;
const SIZE = RATE / BEATS;

class Track extends EventTarget {
  live = true;
  stop() {
    this.live = false;
  }
  getSettings() {
    return browser.settings;
  }
}
class Stream {
  tracks = [new Track(), new Track()];
  getTracks() {
    return this.tracks;
  }
  getAudioTracks() {
    return this.tracks;
  }
}
const node = { connect: (to: unknown) => to };
class Context {
  sampleRate = RATE;
  state = 'suspended';
  destination = {};
  audioWorklet = { addModule: (url: string) => browser.load(url) };
  constructor() {
    browser.contexts.push(this);
  }
  createMediaStreamSource() {
    return node;
  }
  createAnalyser() {
    return {};
  }
  async resume() {
    this.state = 'running';
  }
  async close() {
    this.state = 'closed';
  }
}
class Tape {
  port = { onmessage: (_: { data: Float32Array }) => {} };
  options: AudioWorkletNodeOptions;
  constructor(_context: unknown, _name: string, options: AudioWorkletNodeOptions) {
    this.options = options;
    browser.tape = this;
  }
  connect = (to: unknown) => to;
}

/** What the browser does, and what was asked of it. */
const fresh = () => ({
  asked: [] as MediaStreamConstraints[],
  streams: [] as Stream[],
  contexts: [] as Context[],
  tape: null as Tape | null,
  settings: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } as object,
  page: new EventTarget(),
  document: Object.assign(new EventTarget(), { hidden: false }),
  session: { type: 'playback' },
  /** The visitor's answer: yes, unless a test says something else. */
  answer: async () => {},
  load: async (_url: string) => {},
});
let browser = fresh();

const world = (other: Partial<World> = {}): World => ({
  secure: true,
  devices: {
    async getUserMedia(what?: MediaStreamConstraints) {
      browser.asked.push({ ...what, session: browser.session.type } as MediaStreamConstraints);
      await browser.answer();
      const stream = new Stream();
      browser.streams.push(stream);
      return stream as unknown as MediaStream;
    },
  },
  Context: Context as unknown as World['Context'],
  Tape: Tape as unknown as World['Tape'],
  page: browser.page,
  document: browser.document,
  session: browser.session,
  ...other,
});

const settled = () => new Promise((go) => setImmediate(go));
/** Every microphone that was ever opened is closed, and so is the clock of the sound. */
const allClosed = () =>
  browser.contexts.length > 0 &&
  browser.streams.every((stream) => stream.tracks.every((track) => !track.live)) &&
  browser.contexts.every((context) => context.state === 'closed');

/** So many seconds of a tone reach the page. */
function plays(seconds: number, loud = 0.2) {
  for (let i = 0; i < seconds * BEATS; i++)
    browser.tape!.port.onmessage({
      data: Float32Array.from({ length: SIZE }, (_, k) => loud * (0.5 + 0.5 * Math.sin(i)) * Math.sin(k / 7)),
    });
}

/** Why there is no song. (All its samples would be too much for a message of `assert`.) */
const why = async (answer: Promise<Answer>) => {
  const it = await answer;
  return 'reason' in it ? it.reason : 'there is a song';
};

/** Opens the microphone and waits until it listens. */
async function opened(other?: Partial<World>) {
  const microphone = createMicrophone(world(other));
  const begins = mock.fn();
  const answer = microphone.listen({ begins });
  await settled();
  assert.equal(begins.mock.callCount(), 1, 'it listens');
  assert.ok(browser.streams[0].tracks.every((track) => track.live));
  return { microphone, answer };
}

beforeEach(() => {
  browser = fresh();
});

describe('the microphone closes', () => {
  it('when the time is over', async () => {
    const { answer } = await opened();
    plays(LISTENS - 1);
    assert.ok(!allClosed());
    plays(1);
    assert.ok(allClosed());
    const heard = await answer;
    assert.ok('samples' in heard && heard.samples.length === LISTENS * RATE);
  });

  it('on "Stop", and what was heard until then counts', async () => {
    const { microphone, answer } = await opened();
    plays(5);
    assert.equal(microphone.seconds, 5);
    microphone.stop();
    assert.ok(allClosed());
    const heard = await answer;
    assert.ok('samples' in heard && heard.samples.length === 5 * RATE && heard.levels.length === 5 * BEATS);
  });

  it('on "Stop" before there is enough for a part', async () => {
    const { microphone, answer } = await opened();
    plays(LEAST - 0.3);
    microphone.stop();
    assert.ok(allClosed());
    assert.equal(await why(answer), 'left');
  });

  it('when the visitor goes to another step', async () => {
    const { microphone, answer } = await opened();
    plays(9);
    microphone.leave();
    assert.ok(allClosed());
    assert.equal(await why(answer), 'left');
  });

  it('when the page is closed', async () => {
    const { answer } = await opened();
    plays(9);
    browser.page.dispatchEvent(new Event('pagehide'));
    assert.ok(allClosed());
    assert.equal(await why(answer), 'left');
  });

  it('when the visitor goes to another tab, but not when the page is seen again', async () => {
    const { answer } = await opened();
    browser.document.dispatchEvent(new Event('visibilitychange'));
    assert.ok(!allClosed());
    browser.document.hidden = true;
    browser.document.dispatchEvent(new Event('visibilitychange'));
    assert.ok(allClosed());
    assert.equal(await why(answer), 'left');
  });

  it('at once, when the yes comes after the visitor has gone', async () => {
    let yes = () => {};
    browser.answer = () => new Promise((go) => (yes = go));
    const microphone = createMicrophone(world());
    const answer = microphone.listen();
    await settled();
    microphone.leave();
    assert.equal(await why(answer), 'left');
    yes();
    await settled();
    assert.equal(browser.streams.length, 1);
    assert.ok(allClosed());
    assert.equal(browser.tape, null, 'and it has heard nothing');
  });

  it('at once, when the yes comes while another tab is to be seen', async () => {
    browser.answer = async () => {
      browser.document.hidden = true;
    };
    assert.deepEqual(await createMicrophone(world()).listen(), { reason: 'left' });
    assert.ok(allClosed());
  });

  it('by the clock, also when a busy device hands over only half of the sound', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { answer } = await opened();
    for (let i = 0; i < 5; i++) {
      t.mock.timers.tick(3000);
      plays(1.5);
    }
    assert.ok(!allClosed());
    t.mock.timers.tick(500);
    assert.ok(allClosed());
    const heard = await answer;
    assert.ok('samples' in heard && heard.samples.length === 7.5 * RATE);
  });

  it('by the clock, and says so when that was too little', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { answer } = await opened();
    for (let i = 0; i < 5; i++) {
      t.mock.timers.tick(3000);
      plays(0.5);
    }
    t.mock.timers.tick(500);
    assert.ok(allClosed());
    assert.equal(await why(answer), 'lost');
  });

  it('before it opens, when our own recorder does not load', async (t) => {
    t.mock.method(console, 'warn', () => {});
    browser.load = async () => {
      throw new Error('no such file');
    };
    assert.deepEqual(await createMicrophone(world()).listen(), { reason: 'unable' });
    assert.ok(allClosed());
    assert.equal(browser.asked.length, 0);
  });

  it('before it opens, when the visitor leaves while the recorder is still loading', async () => {
    let loaded = () => {};
    browser.load = () => new Promise((go) => (loaded = go));
    const microphone = createMicrophone(world());
    const begins = mock.fn();
    const answer = microphone.listen({ begins });
    await settled();
    microphone.leave();
    loaded();
    await settled();
    assert.ok(allClosed());
    assert.deepEqual([begins.mock.callCount(), browser.asked.length], [0, 0]);
    assert.equal(await why(answer), 'left');
  });

  it('when the browser takes it away', async () => {
    const { answer } = await opened();
    plays(4);
    browser.streams[0].tracks[0].dispatchEvent(new Event('ended'));
    assert.ok(allClosed());
    assert.equal(await why(answer), 'lost');
  });

  it('not while the browser still asks: its question can hide the page', async () => {
    browser.answer = async () => {
      for (const hidden of [true, false]) {
        browser.document.hidden = hidden;
        browser.document.dispatchEvent(new Event('visibilitychange'));
      }
    };
    const { microphone } = await opened();
    microphone.leave();
  });

  it('when nothing comes from it at all', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { answer } = await opened();
    t.mock.timers.tick(6000);
    t.mock.timers.tick(500);
    assert.ok(allClosed());
    assert.equal(await why(answer), 'lost');
  });

  it('when nothing more comes from it, but not when the page itself was busy', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { answer } = await opened();
    t.mock.timers.tick(6000);
    plays(1); // it was waiting while the page stood still
    t.mock.timers.tick(500);
    assert.ok(!allClosed());
    t.mock.timers.tick(6000);
    t.mock.timers.tick(500);
    assert.ok(allClosed());
    assert.equal(await why(answer), 'lost');
  });

  it('when somebody listens once more before the first one is over', async () => {
    const { microphone, answer } = await opened();
    const second = microphone.listen();
    assert.equal(await why(answer), 'left');
    assert.ok(browser.streams[0].tracks.every((track) => !track.live));
    await settled();
    assert.ok(browser.streams[1].tracks.every((track) => track.live));
    microphone.leave();
    assert.ok(allClosed());
    await second;
  });

  it('for good: what still arrives is not heard', async () => {
    const { microphone, answer } = await opened();
    plays(5);
    microphone.stop();
    plays(5);
    browser.page.dispatchEvent(new Event('pagehide'));
    const heard = await answer;
    assert.ok('samples' in heard && heard.samples.length === 5 * RATE && heard.levels.length === 5 * BEATS);
  });
});

describe('the microphone is asked', () => {
  it('for the sound as it is, by a page that wants to listen', async () => {
    const { microphone } = await opened();
    assert.deepEqual(browser.asked, [
      {
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        // an iPhone refuses it while this says "playback"
        session: 'play-and-record',
      },
    ]);
    assert.deepEqual(browser.tape!.options.processorOptions, { size: SIZE });
    microphone.leave();
    assert.equal(browser.session.type, 'playback');
  });

  for (const [name, reason] of [
    ['NotAllowedError', 'refused'],
    ['NotFoundError', 'missing'],
    ['NotReadableError', 'busy'],
    ['InvalidStateError', 'unable'],
  ])
    it(`and ${name} means: ${reason}`, async (t) => {
      const warn = t.mock.method(console, 'warn', () => {});
      browser.answer = async () => {
        throw new DOMException('no', name);
      };
      assert.deepEqual(await createMicrophone(world()).listen(), { reason });
      assert.equal(browser.session.type, 'playback');
      assert.equal(warn.mock.callCount(), +(reason === 'unable'), 'only what nobody has decided is for the console');
    });

  it('not at all without https, or in a browser that cannot do it', async () => {
    assert.deepEqual(await createMicrophone(world({ secure: false, devices: undefined })).listen(), { reason: 'insecure' });
    assert.deepEqual(await createMicrophone(world({ devices: undefined })).listen(), { reason: 'unable' });
    assert.deepEqual(await createMicrophone(world({ Tape: undefined })).listen(), { reason: 'unable' });
    assert.equal(browser.asked.length, 0);
  });
});

describe('what was heard', () => {
  const tone = (seconds: number, loud: number) =>
    Float32Array.from({ length: seconds * 8000 }, (_, i) => loud * Math.sin(i / 3));
  const levels = (...some: number[]) => some.flatMap((x) => Array.from({ length: 40 }, (_, i) => x * (1 - (i % 4) / 5)));

  it('says what the device has done to it', async () => {
    const { microphone, answer } = await opened();
    plays(4);
    microphone.stop();
    assert.ok('how' in (await answer) && ((await answer) as { how: string }).how === '48 kHz, as the device hears it');

    browser = fresh();
    browser.settings = { echoCancellation: false, noiseSuppression: true, autoGainControl: true };
    const other = await opened();
    plays(4);
    other.microphone.stop();
    assert.equal(
      ((await other.answer) as { how: string }).how,
      '48 kHz, changed by this device: noise suppression, automatic level',
    );
  });

  it('is too quiet: nothing, next to nothing, or a soft and even noise', async () => {
    assert.ok(isQuiet([]));
    assert.ok(isQuiet(levels(0)));
    assert.ok(isQuiet(levels(0.0005)));
    assert.ok(isQuiet(Array.from({ length: 300 }, (_, i) => 0.003 * (1 + 0.1 * Math.sin(i)))));
    const { answer } = await opened();
    plays(LISTENS, 0.0001);
    assert.ok(allClosed());
    assert.equal(await why(answer), 'quiet');
  });

  it('is loud enough: soft music, and also a loud even tone', () => {
    assert.ok(!isQuiet(levels(0.002, 0.003, 0.001)));
    assert.ok(!isQuiet(Array.from({ length: 300 }, () => 0.05)));
  });

  it('has a loudest part', () => {
    const song = [...Array(100).fill(0.1), ...Array(60).fill(0.9), ...Array(140).fill(0.1)];
    assert.equal(loudest(song, 3, 20), 5);
    assert.equal(loudest(song.slice(0, 50), 8, 20), 0, 'shorter than the part: from the beginning');
    assert.equal(loudest(Array(300).fill(0.5), 8, 20), 0, 'the same everywhere: from the beginning');
  });

  it('becomes a file with a name, as loud as it may be', async () => {
    const samples = tone(15, 0.01);
    const file = asFile({ samples, rate: 8000, levels: Array(300).fill(0.007), how: '' }, new Date(2026, 0, 5, 14, 5));
    assert.equal(file.name, 'What I heard at 14:05.wav');
    const bytes = new DataView(await file.arrayBuffer());
    assert.equal(bytes.getUint32(24, true), 8000);
    assert.equal(bytes.byteLength, 44 + 2 * samples.length);
    let peak = 0;
    for (let at = 44; at < bytes.byteLength; at += 2) peak = Math.max(peak, Math.abs(bytes.getInt16(at, true)));
    assert.ok(peak > 28000 && peak < 29500, `peak ${peak}`);
  });

  it('is not made quiet by a knock on the phone', async () => {
    const samples = tone(15, 0.01);
    samples[4000] = 0.5;
    const file = asFile({ samples, rate: 8000, levels: Array(300).fill(0.007), how: '' }, new Date());
    const bytes = new DataView(await file.arrayBuffer());
    const music = Math.abs(bytes.getInt16(44 + 2 * 5, true) / samples[5]);
    const alone = (0.891 * 32767) / 0.5; // what a value would become if the knock decided
    assert.ok(music > 1.9 * alone, `${music} instead of ${alone}`);
  });

  it('loses its last moment when a finger has stopped it', async () => {
    const file = asFile({ samples: tone(5, 0.1), rate: 8000, levels: Array(100).fill(0.07), how: '' }, new Date());
    assert.equal(file.size, 44 + 2 * 4.85 * 8000);
  });
});

it('the recorder hands over pieces of one size, and nothing is lost between them', async () => {
  const sent: Float32Array[] = [];
  let Recorder: new (options: object) => { process(inputs: Float32Array[][]): boolean } = null!;
  Object.assign(globalThis, {
    AudioWorkletProcessor: class {
      port = { postMessage: (piece: Float32Array) => sent.push(piece) };
    },
    registerProcessor: (name: string, it: typeof Recorder) => {
      assert.equal(name, 'tape');
      Recorder = it;
    },
  });
  // @ts-expect-error a script for the thread of the sound, without types
  await import('../src/sketch/tape.js');
  const recorder = new Recorder({ processorOptions: { size: 300 } });
  let next = 0;
  for (let i = 0; i < 10; i++) assert.ok(recorder.process([[Float32Array.from({ length: 128 }, () => next++)]]));
  assert.ok(recorder.process([[]]), 'it waits while there is no sound');
  assert.deepEqual(
    sent.map((piece) => piece.length),
    [300, 300, 300, 300],
  );
  assert.ok(sent.flatMap((piece) => [...piece]).every((x, i) => x === i));
});
