// microphone.ts — the page listens to a song that plays near it. The microphone
// is open for one song and at most fifteen seconds, and what it hears becomes a
// WAV file, like one that somebody chooses.
//
// One promise stands above everything else here: the microphone closes as soon as
// the listening is over, however it ends. The time is up, "Stop", another step of
// the page, another tab, a page that is closed, a mistake of our own, or a browser
// that says yes when nobody waits for it any more: all of them go through `end`,
// and `end` stops every track before anybody gets an answer.
import { encodeWavPcm16Mono } from '../lib/wav.ts';

/** So many seconds, and then it closes by itself. */
export const LISTENS = 15;
/** The server takes parts of 3 seconds and more, and a little goes with the finger on "Stop". */
export const LEAST = 3.3;
/** How often in a second it says how loud it is. */
export const BEATS = 20;
/** The finger that stops it can be heard, too. */
const THUMP = 0.15;
/** So long nothing may arrive from an open microphone, in milliseconds. */
const PATIENCE = 6000;
/** A device that has too much to do hands over less than a second of sound in a second. The clock counts, not the sound. */
const LATE = 500;

/** Made for speech, these three take the music out of the sound. Some devices do them all the same, see `how`. */
const RAW = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };

/** Why there is nothing to hear. */
export type Reason =
  | 'refused' // somebody, or a setting, says no
  | 'missing' // there is no microphone
  | 'busy' // another program has it, or it does not start
  | 'insecure' // a page without https
  | 'unable' // a browser that cannot do this
  | 'quiet' // it was open, but there was no music
  | 'left' // the visitor has gone somewhere else
  | 'lost'; // it was closed from outside, or nothing comes from it

export interface Heard {
  samples: Float32Array;
  rate: number;
  /** How loud it was, one value for every twentieth of a second. */
  levels: number[];
  /** What the device has done to the sound, for "Details". */
  how: string;
}
export type Answer = Heard | { reason: Reason };

export interface Watcher {
  /** The browser has said yes, and it listens from now on. The analyser hears the same. */
  begins?(analyser: AnalyserNode): void;
  /** The next twentieth of a second was so loud; `levels` are all of them until now. */
  hears?(levels: number[]): void;
}

/** What of the browser this needs. The tests bring their own. */
export interface World {
  secure: boolean;
  devices?: Pick<MediaDevices, 'getUserMedia'>;
  Context?: new () => AudioContext;
  Tape?: new (context: BaseAudioContext, name: string, options?: AudioWorkletNodeOptions) => AudioWorkletNode;
  page: EventTarget;
  document: EventTarget & { readonly hidden: boolean };
  /** iPhones: what the sound of this page is for. */
  session?: { type: string };
}

const browser = (): World => ({
  secure: window.isSecureContext,
  devices: navigator.mediaDevices,
  Context: window.AudioContext,
  Tape: window.AudioWorkletNode,
  page: window,
  document,
  session: (navigator as { audioSession?: { type: string } }).audioSession,
});

const NAMES: Record<string, Reason> = {
  NotAllowedError: 'refused',
  SecurityError: 'refused',
  NotFoundError: 'missing',
  OverconstrainedError: 'missing',
  NotReadableError: 'busy',
  AbortError: 'busy',
};
const reasonOf = (error: unknown): Reason => NAMES[(error as Error | undefined)?.name ?? ''] ?? 'unable';

export function createMicrophone(world: World = browser()) {
  let closes: ((reason: Reason | null) => void) | null = null;
  let seconds = () => 0;

  /** Opens the microphone. The answer comes when it is closed again, and there is always one. */
  function listen({ begins, hears }: Watcher = {}): Promise<Answer> {
    closes?.('left');
    return new Promise((answer) => {
      const pieces: Float32Array[] = [];
      const levels: number[] = [];
      let stream: MediaStream | null = null;
      let context: AudioContext | null = null;
      let count = 0;
      let over = false;
      let silence: ReturnType<typeof setTimeout> | undefined;
      let limit: ReturnType<typeof setTimeout> | undefined;

      const end = (reason: Reason | null) => {
        if (over) return;
        over = true;
        closes = null;
        seconds = () => 0;
        hush(stream);
        clearTimeout(silence);
        clearTimeout(limit);
        world.page.removeEventListener('pagehide', leaves);
        world.document.removeEventListener('visibilitychange', hides);
        const rate = context?.sampleRate ?? 0;
        void context?.close().catch(() => {});
        session('playback');
        if (reason) answer({ reason });
        else if (isQuiet(levels)) answer({ reason: 'quiet' });
        else answer({ samples: joined(pieces, count), rate, levels, how: howOf(stream, rate) });
      };
      const leaves = () => end('left');
      const hides = () => world.document.hidden && stream && end('left');

      // Nothing arrives: a call on a phone, or a clock that stands still. A page that was busy itself has the pieces
      // still waiting when the time is over, so it gets a moment to take them
      const patient = () => {
        clearTimeout(silence);
        silence = setTimeout(() => (silence = setTimeout(() => end('lost'), 500)), PATIENCE);
      };

      const piece = (samples: Float32Array, rate: number) => {
        if (over) return;
        pieces.push(samples);
        count += samples.length;
        let sum = 0;
        for (const x of samples) sum += x * x;
        levels.push(Math.sqrt(sum / samples.length));
        patient();
        hears?.(levels);
        if (count >= LISTENS * rate) end(null);
      };

      const open = async () => {
        const { devices, Context, Tape } = world;
        if (!devices?.getUserMedia || !Context || !Tape) return end(world.secure ? 'unable' : 'insecure');
        // Our own recorder comes first: when it does not load, nobody has to open a microphone for nothing, and an open
        // one has nothing to wait for
        context = new Context();
        const { sampleRate } = context;
        await context.audioWorklet.addModule(new URL('./tape.js', import.meta.url).href);
        if (over) return;
        // An iPhone refuses the microphone to a page that has said its sound is only to be played (music.js)
        session('play-and-record');
        const given = await devices.getUserMedia({ audio: RAW });
        // Nobody waits for it any more: it closes before it has heard anything
        if (over) return hush(given);
        stream = given;
        if (world.document.hidden) return end('left');
        for (const track of given.getAudioTracks()) track.addEventListener('ended', () => end('lost'));
        patient();
        limit = setTimeout(() => end(seconds() >= LEAST ? null : 'lost'), 1000 * LISTENS + LATE);
        const source = context.createMediaStreamSource(given);
        const analyser = Object.assign(context.createAnalyser(), { fftSize: 4096, smoothingTimeConstant: 0.55 });
        const tape = new Tape(context, 'tape', {
          channelCount: 1,
          channelCountMode: 'explicit',
          processorOptions: { size: Math.round(sampleRate / BEATS) },
        });
        tape.port.onmessage = ({ data }) => piece(data, sampleRate);
        source.connect(analyser);
        // What leads nowhere is not computed in every browser. The tape itself gives no sound
        source.connect(tape).connect(context.destination);
        seconds = () => count / sampleRate;
        if (context.state !== 'running') await context.resume();
        if (!over) begins?.(analyser);
      };

      const session = (type: string) => {
        if (world.session) world.session.type = type;
      };

      closes = end;
      world.page.addEventListener('pagehide', leaves);
      world.document.addEventListener('visibilitychange', hides);
      open().catch((error) => {
        const reason = reasonOf(error);
        // The others are what a visitor or a device has decided, and the page says it
        if (!over && reason === 'unable') console.warn(error);
        end(reason);
      });
    });
  }

  return {
    listen,
    /** That is enough: what was heard until now is the answer. */
    stop: () => closes?.(seconds() >= LEAST ? null : 'left'),
    /** The visitor goes somewhere else: nothing of it is kept. */
    leave: () => closes?.('left'),
    get seconds() {
      return seconds();
    },
  };
}

function hush(stream: MediaStream | null) {
  for (const track of stream?.getTracks() ?? []) track.stop();
}

function joined(pieces: Float32Array[], count: number) {
  const all = new Float32Array(count);
  let at = 0;
  for (const piece of pieces) {
    all.set(piece, at);
    at += piece.length;
  }
  return all;
}

const inDb = (x: number) => 20 * Math.log10(Math.max(x, 1e-9));
/** So loud is it in its loud, and in its quiet moments. */
function span(levels: number[]) {
  const sorted = [...levels].sort((a, b) => a - b);
  const at = (part: number) => sorted[Math.floor(part * (sorted.length - 1))] ?? 0;
  return { loud: at(0.95), soft: at(0.1) };
}

/**
 * Was there no music? Next to nothing, or a soft and even noise. How much a phone
 * hands over depends on the phone, so the first limit is a low one: an even noise
 * is told from music by how little it changes.
 */
export function isQuiet(levels: number[]): boolean {
  const { loud, soft } = span(levels);
  const db = inDb(loud);
  return db < -62 || (db < -45 && db - inDb(soft) < 5);
}

/** What was done to the sound against our wish. A browser that says nothing about it gets no claim either. */
function howOf(stream: MediaStream | null, rate: number): string {
  const settings: MediaTrackSettings = stream?.getAudioTracks()[0]?.getSettings?.() ?? {};
  const done = [
    settings.echoCancellation && 'echo cancellation',
    settings.noiseSuppression && 'noise suppression',
    settings.autoGainControl && 'automatic level',
  ].filter(Boolean);
  const khz = `${Number((rate / 1000).toFixed(1))} kHz`;
  return done.length ? `${khz}, changed by this device: ${done.join(', ')}` : `${khz}, as the device hears it`;
}

/** Where the loudest `length` seconds begin. `levels`: so many of them per second. */
export function loudest(levels: ArrayLike<number>, length: number, perSecond: number): number {
  const size = Math.round(length * perSecond);
  let sum = 0;
  let best = 0;
  let from = 0;
  for (let i = 0; i < levels.length; i++) {
    sum += levels[i] - (i >= size ? levels[i - size] : 0);
    if (i >= size - 1 && sum > best + 1e-6) {
      best = sum;
      from = i - size + 1;
    }
  }
  return from / perSecond;
}

/**
 * The song as a file. A phone hands over very little, so it is made loud enough to
 * be listened to. A knock on the phone must not decide how loud: the music may be
 * up to twice as loud as its highest peak allows, and what sticks out is cut off.
 */
export function asFile({ samples, rate, levels }: Heard, at: Date): File {
  const enough = samples.length / rate >= LISTENS ? samples : samples.subarray(0, samples.length - THUMP * rate);
  let peak = 1e-9;
  for (const x of enough) peak = Math.max(peak, Math.abs(x));
  const gain = Math.min(2 / peak, Math.max(1 / peak, 0.12 / span(levels).loud));
  const loud = enough.map((x) => Math.min(1, Math.max(-1, x * gain)));
  const two = (n: number) => String(n).padStart(2, '0');
  const name = `What I heard at ${two(at.getHours())}:${two(at.getMinutes())}`;
  return new File([encodeWavPcm16Mono(loud, rate)], `${name}.wav`, { type: 'audio/wav' });
}
