// conversion.ts — a song becomes code: the connection and its job, the song on
// this device, and the rules that need both. No React and no DOM, so every page
// of the app uses the same one and Node can test it (test/conversion.test.ts).
//
// The rules:
//   1. Convert a range of the uploaded song; cut in the browser only while the
//      upload is still going up or has failed.
//   2. If the server has forgotten the upload (a restart, or the hour is up),
//      send the kept file again, once per song, and convert again by itself,
//      instead of the dead end "that upload has expired". If it does not get
//      through, rule 1 cuts the selection here.
//   3. An example (examples.ts) is on the server already: nothing goes up. When
//      the server does not know it, rule 2 sends it like any other song.
//   4. A new song and "Replace file" stop the running conversion and take the
//      old song off the device, so a new song can never show the old one's code.
//   5. The code on the sheet belongs to the visitor (`sheet`, lib/versions.ts).
//      Every result of the server is one more version of it, and what was typed
//      stays with the version before. It survives a reload like the song does:
//      then the sheet shows what was typed, and Undo leads to what the server
//      had sent. Only the code of another part or another song takes its place.
//
// Seven races live here. They could show the wrong song, or let the server work for nobody:
//   * a second file is picked while the first is still going up: the first
//     upload is aborted, and its late answer is dropped by the pick number;
//   * the visitor stops, or picks another song, before the server has named the
//     job: it is cancelled as soon as it is named;
//   * the same while the browser is still cutting: then nothing is sent at all;
//   * the visitor stops while there is no connection: the page lets go at once,
//     and the server hears of it with the next connection;
//   * a second tab picks another song: this tab leaves that one alone, and does
//     not take it for its own after a reload (lib/keep.ts, savedAt);
//   * the visitor stops a rewrite before the server has taken it. Its answer
//     names the job on the screen, so it would look like ours: it is cancelled;
//   * a wish is lost with the connection, before the server has heard it. The
//     server then says "done" as if nothing had been asked: the page says it.
import {
  encodeJobCreate, type CodegenMode, type JobRegenerate, type JobResultMsg, type ModelChoice, type ServerMsg,
} from '../protocol.ts';
import { sliceAndResample, TARGET_SAMPLE_RATE } from './audio.ts';
import {
  initialJobState, isOurs, isWorking, jobReducer, keepEffect, type Action, type JobState,
} from './jobstate.ts';
import {
  forgetAll, forgetJob, forgetSheet, forgetWhenStale, keepTrack, keepUploadId, keptTrack, rememberedJob,
  rememberedSheet, rememberedSong, rememberJob, rememberSheet, rememberSong, type ForgetTimer, type Part, type Sheet,
} from './keep.ts';
import { uploadTrack } from './upload.ts';
import { add, begin, codeOf, redo, type, undo, type History } from './versions.ts';
import { encodeWavPcm16Mono } from './wav.ts';
import { ReconnectingSocket, wsUrl } from './ws.ts';

export interface TrackState {
  file: File | null;
  /** What the server calls this song: once the upload is through, and from the start for an example. */
  uploadId: string | null;
  /** Length the server measured (null while we only have the file). */
  durationSec: number | null;
  /** 0…1 while the song is going up, null otherwise. */
  progress: number | null;
  /** This song came back from the device after a reload. */
  restored: boolean;
  /** The upload did not get through; conversion falls back to cutting here. */
  failed: boolean;
}

export interface ConvertRequest {
  selection: Part;
  prompt?: string;
  codegen: CodegenMode;
  model: ModelChoice;
  /** Peak level the snippet is brought to (dBFS), see lib/wav.ts. */
  peakDb: number;
  /** Only needed when the upload is not through: then we cut here. */
  audioBuffer?: AudioBuffer | null;
  maxWavBytes: number;
}

export interface Problem {
  code: string;
  message: string;
}

export interface ConversionState {
  job: JobState;
  track: TrackState;
  /** The code of the result on the screen, with what the visitor has made of it (rule 5). */
  sheet: Sheet | null;
  /** The server had lost the song, and it is being sent again (rule 2). */
  repairing: boolean;
  /** The browser is cutting the selection itself (rule 1). */
  preparing: boolean;
}

/** The seams the tests use; the app needs none of them. */
export interface ConversionDeps {
  url?: string;
  openSocket?: (url: string) => WebSocket;
  upload?: typeof uploadTrack;
  cut?: (req: ConvertRequest) => Promise<ArrayBuffer>;
}

const NO_SONG: TrackState = {
  file: null, uploadId: null, durationSec: null, progress: null, restored: false, failed: false,
};
const NOT_PREPARED: Problem = { code: 'prepare_failed', message: 'Could not prepare the audio snippet.' };
const WISH_LOST: Problem = { code: 'wish_lost', message: 'The connection broke off before the server had your wish.' };
/** A version that no wish has made: written from the notes once more. */
export const AGAIN = 'written again';

async function cutHere({ audioBuffer, selection, peakDb }: ConvertRequest): Promise<ArrayBuffer> {
  const samples = await sliceAndResample(audioBuffer!, selection.start, selection.end);
  return encodeWavPcm16Mono(samples, TARGET_SAMPLE_RATE, peakDb);
}

export class Conversion {
  private state: ConversionState = {
    job: initialJobState, track: NO_SONG, sheet: null, repairing: false, preparing: false,
  };
  private readonly listeners = new Set<() => void>();
  private readonly deps: ConversionDeps;
  private socket: ReconnectingSocket | null = null;

  /** Which pick an answer belongs to. Counts up on every pick and on replace. */
  private pickNumber = 0;
  private uploading: AbortController | null = null;
  /** The moment this song was picked: its name in the store. */
  private savedAt: number | null = null;
  /** The hour the page promises, kept by a timer, not only by a check on the next visit. */
  private hour: ForgetTimer | null = null;
  /** What the visitor asked for last; null once they have let go of it. */
  private wanted: ConvertRequest | null = null;
  /** The one repeated upload this song gets. */
  private sentAgain = false;
  /** Jobs the visitor has stopped, until the server has heard of it. */
  private readonly unwanted = new Set<string>();
  /** The same for a request that had no answer yet when they stopped it. */
  private readonly letGoOf = new Set<string>();
  /** Job and revision, when "done" was the last the server has said of it on this connection. */
  private done = '';
  /** Which part of the song each job of this page is about. */
  private readonly parts = new Map<string, Part>();

  constructor(deps: ConversionDeps = {}) {
    this.deps = deps;
  }

  // ---------------------------------------------------------------- the page's side

  getState = (): ConversionState => this.state;

  /** Calls back after every change; the answer ends it. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  /** Connect, and bring back what a reload has left behind. */
  open = (): void => {
    const socket = new ReconnectingSocket(this.deps.url ?? wsUrl(), { open: this.deps.openSocket });
    socket.onMessage = (msg) => this.receive(msg);
    socket.onState = (state) => this.act({ kind: 'connection', state });
    socket.onOpen = () => {
      for (const jobId of this.unwanted) socket.send({ type: 'job.cancel', jobId });
      this.unwanted.clear();
      this.letGoOf.clear(); // no answer comes from the connection before
      this.done = '';
      this.claimBack();
    };
    this.socket = socket;
    socket.connect();
    void this.bringSongBack(socket);
  };

  close = (): void => {
    this.socket?.close();
    this.socket = null;
    this.hour?.stop();
    this.hour = null;
  };

  /**
   * A new song. Replaces whatever was here, on the screen and on the device.
   * `known`: the server has it already, under this id, so nothing is sent.
   */
  pick = (file: File, known: string | null = null): void => {
    this.cancel();
    forgetJob();
    forgetSheet();
    this.sentAgain = false;
    const pick = (this.pickNumber += 1);
    const at = Date.now();
    this.set({
      job: jobReducer(this.state.job, { kind: 'reset' }), track: { ...NO_SONG, file, uploadId: known }, sheet: null,
    });
    void keepTrack(file, at, known).catch(() => {});
    this.own(at);
    if (known === null) void this.send(file, pick);
    else this.stopUpload(); // of the song before
  };

  /** "Replace file": stop the conversion, and the song leaves the screen and the device. */
  replace = (): void => {
    const at = this.savedAt;
    this.letGoOfSong();
    if (at !== null) void forgetAll(at).catch(() => {});
  };

  /**
   * The same, and no song is left on this device, also not one that another tab
   * has put there. Resolves when it is gone.
   */
  forgetEverySong = (): Promise<void> => {
    this.letGoOfSong();
    return forgetAll('any');
  };

  /** Resolves with what went wrong before anything was sent, else with null. */
  convert = async (req: ConvertRequest): Promise<Problem | null> => {
    // A second tap on a button that is about to go away.
    if (isWorking(this.state.job) || this.state.repairing || this.state.preparing) return null;
    return this.convertWith(req, this.state.track.uploadId);
  };

  /** Write the code of the result again. The song is not listened to a second time. */
  regenerate = (opts: JobRegenerate): void => {
    // The result on the screen is what gets written again, also when a newer
    // selection has failed in the meantime.
    const { job } = this.state;
    this.writeAgain(job.result?.jobId ?? job.jobId, opts);
  };

  /** Only the code has failed: once more from the notes, which are still on the screen. */
  finish = (): void => this.writeAgain(this.state.job.notes?.jobId ?? null, {});

  /**
   * Change the code on the sheet as this wish says it, and nothing else in it.
   * `marked`: only this piece, as places in the text.
   */
  change = (wish: string, marked?: { from: number; to: number }): void => {
    const { job, sheet } = this.state;
    if (!sheet || isWorking(job)) return;
    this.regenerate({ prompt: wish, code: codeOf(sheet.history), marked });
    if (this.state.job.pendingRequestId) this.lay({ ...sheet, wish }); // it is on its way
  };

  /** The visitor has typed: the text on the sheet is this now. */
  type = (code: string): void => this.turn((history) => type(history, code));
  /** One step back, or forth again. */
  undo = (): void => this.turn(undo);
  redo = (): void => this.turn(redo);
  /** Another code on the sheet, as a version with this name. */
  put = (name: string, code: string): void => this.turn((history) => add(history, name, code));

  /** Stop the conversion, also one that would start by itself (rule 2). */
  cancel = (): void => {
    this.wanted = null;
    const { job } = this.state;
    if (job.pendingRequestId) this.letGoOf.add(job.pendingRequestId);
    if (job.jobId && !job.pendingRequestId && isWorking(job)) {
      this.unwanted.add(job.jobId);
      // The server has the last word ("cancelled"): until then its place is
      // taken, and a new conversion would be refused.
      if (this.socket?.send({ type: 'job.cancel', jobId: job.jobId })) return;
      // No connection, so nobody waits for that word. A reload comes back to
      // the result before, if there is one.
      const last = job.result?.jobId;
      if (last) rememberJob({ jobId: last, part: this.partOf(last) });
      else forgetJob();
    }
    // Or the server has not named the job yet: when it does, the answer is not
    // ours any more, and the job is cancelled then (see receive). Or there is
    // no job, because the song is still on its way up again.
    this.set({ repairing: false, job: jobReducer(job, { kind: 'letGo' }) });
  };

  /** The part of the song this job is about; null when it is another tab's or too old. */
  partOf = (jobId: string): Part | null => this.parts.get(jobId) ?? null;

  // ---------------------------------------------------------------- the state

  private set(part: Partial<ConversionState>) {
    this.state = { ...this.state, ...part };
    for (const listener of [...this.listeners]) listener();
  }

  private act(action: Action) {
    this.set({ job: jobReducer(this.state.job, action) });
  }

  private setTrack(part: Partial<TrackState>) {
    this.set({ track: { ...this.state.track, ...part } });
  }

  // ---------------------------------------------------------------- the sheet (rule 5)

  /** This lies on the sheet now, and a reload finds it. `job`: what has changed with it. */
  private lay(sheet: Sheet, job = this.state.job) {
    this.set({ sheet, job });
    // After a reload the job can be back before the song is.
    const savedAt = this.savedAt ?? rememberedSong();
    if (savedAt !== null) rememberSheet(sheet, savedAt);
  }

  /** The visitor goes on with the code as it is, so a wish that has failed is over. */
  private turn(how: (history: History) => History) {
    const { sheet } = this.state;
    const history = sheet && how(sheet.history);
    if (history && history !== sheet.history) this.lay({ ...sheet, history, wish: null });
  }

  /** The sheet with this result: a new code, one more version, or the same as before a break or a reload. */
  private sheetWith({ jobId, revision, code, change }: JobResultMsg): Sheet {
    const sheet = this.state.sheet ?? rememberedSheet();
    if (sheet?.jobId !== jobId) return { jobId, revision, history: begin(code), wish: null };
    if (revision <= sheet.revision) return sheet;
    return { jobId, revision, history: add(sheet.history, change?.wish ?? AGAIN, code), wish: null };
  }

  // ---------------------------------------------------------------- the server's side

  private receive(msg: ServerMsg) {
    const { job, track, sheet } = this.state;
    if (msg.type === 'job.accepted' && (!isOurs(msg, job) || this.letGoOf.delete(msg.requestId ?? ''))) {
      // The answer to a request this page has let go of. Nobody will look at
      // the result, so nobody should wait for that job or pay for it.
      this.socket?.send({ type: 'job.cancel', jobId: msg.jobId });
      return;
    }
    if ((msg.type === 'job.error' || msg.type === 'job.result') && msg.jobId) this.unwanted.delete(msg.jobId);
    // What a reload would come back to. Decided from the same state as the
    // screen, so the note can never name a job the screen has let go of.
    const effect = keepEffect(msg, job);
    if (effect.kind === 'remember') {
      // A repeated "write it again" is about the same part as the job itself.
      if (this.wanted && !this.parts.has(effect.jobId)) this.parts.set(effect.jobId, this.wanted.selection);
      rememberJob({ jobId: effect.jobId, part: this.partOf(effect.jobId) });
    }
    if (effect.kind === 'forget') forgetJob();

    if (msg.type === 'job.status') this.done = msg.status === 'done' ? `${msg.jobId}/${msg.revision}` : '';

    const next = jobReducer(job, { kind: 'server', msg });
    if (next.result && next.result !== job.result) {
      const laid = this.sheetWith(next.result);
      // Asked again after a break, the server has nothing more to do, and does not know the wish.
      const lost = laid.wish !== null && this.done === `${laid.jobId}/${laid.revision}` && !next.pendingRequestId;
      this.lay(laid, lost ? jobReducer(next, { kind: 'localError', ...WISH_LOST }) : next);
      return;
    }
    // Refused ("not so often"): it never was on its way.
    if (msg.type === 'job.error' && msg.requestId && sheet?.wish && next.error !== job.error) {
      this.lay({ ...sheet, wish: null }, next);
      return;
    }
    const gone = next.error !== job.error && next.error?.code === 'upload_not_found';
    const repairing = gone && !this.sentAgain && this.wanted !== null && track.file !== null;
    this.set(repairing ? { job: next, repairing } : { job: next });
    if (repairing) void this.repair();
  }

  /**
   * After a reconnect the job is the one on the screen, after a reload the one
   * this tab wrote down before it went away. With a result on the screen and no
   * job there is nothing to claim: the new request was lost with the old
   * connection, and the page says so.
   */
  private claimBack() {
    const { jobId: current, result } = this.state.job;
    const kept = current || result ? null : rememberedJob();
    const jobId = current ?? kept?.jobId;
    if (!jobId) return;
    if (kept?.part) this.parts.set(jobId, kept.part);
    if (!current) this.act({ kind: 'restore', jobId });
    this.socket?.send({ type: 'job.subscribe', jobId });
  }

  private writeAgain(jobId: string | null, opts: JobRegenerate) {
    if (!jobId) return;
    const requestId = crypto.randomUUID();
    this.request({ requestId, jobId }, (socket) => socket.send({ type: 'job.regenerate', jobId, requestId, ...opts }));
  }

  /** Put a request on the wire. From here on only the answer to it counts. */
  private request(about: { requestId: string; jobId?: string }, send: (socket: ReconnectingSocket) => void) {
    const socket = this.socket?.isOpen ? this.socket : null;
    const action: Action = socket
      ? { kind: 'pending', ...about }
      : { kind: 'localError', code: 'disconnected', message: 'not connected to the server — retrying …' };
    this.set({ repairing: false, job: jobReducer(this.state.job, action) });
    if (socket) send(socket);
  }

  private async convertWith(req: ConvertRequest, uploadId: string | null): Promise<Problem | null> {
    this.wanted = req;
    const requestId = crypto.randomUUID();
    const wishes = {
      requestId, prompt: req.prompt || undefined, codegen: req.codegen, model: req.model, peakDb: req.peakDb,
    };
    const range = { selStartSec: req.selection.start, selEndSec: req.selection.end };
    if (uploadId) {
      this.request({ requestId }, (socket) => socket.send({ type: 'job.create', ...wishes, uploadId, snippet: range }));
      return null;
    }
    // Rule 1: the upload is still running or has failed.
    if (!req.audioBuffer) return NOT_PREPARED;
    this.set({ preparing: true });
    try {
      const wav = await (this.deps.cut ?? cutHere)(req);
      if (this.wanted !== req) return null; // let go of while it was cut
      if (wav.byteLength > req.maxWavBytes) return { code: 'payload_too_large', message: '' };
      const snippet = {
        ...range, sourceName: this.state.track.file?.name, sourceDurationSec: req.audioBuffer.duration,
      };
      this.request({ requestId }, (socket) => socket.sendBinary(encodeJobCreate({ ...wishes, snippet }, wav)));
      return null;
    } catch {
      return NOT_PREPARED;
    } finally {
      this.set({ preparing: false });
    }
  }

  /** Rule 2. Until the request is on its way again the page shows no error. */
  private async repair() {
    const req = this.wanted!;
    this.sentAgain = true;
    const uploadId = await this.send(this.state.track.file!, this.pickNumber);
    if (this.wanted !== req) return; // stopped, or another song, in the meantime
    const problem = await this.convertWith(req, uploadId);
    if (problem) this.set({ repairing: false, job: jobReducer(this.state.job, { kind: 'localError', ...problem }) });
  }

  // ---------------------------------------------------------------- the song

  /** From here on this is the song of this tab. */
  private own(at: number) {
    this.savedAt = at;
    rememberSong(at);
    this.hour?.stop();
    this.hour = forgetWhenStale(at);
  }

  private stopUpload() {
    this.uploading?.abort();
    this.uploading = null;
  }

  /** It leaves the screen, its conversion stops, and nothing late counts for it any more. */
  private letGoOfSong() {
    this.cancel();
    forgetJob();
    forgetSheet();
    this.sentAgain = false;
    this.pickNumber += 1;
    this.stopUpload();
    this.hour?.stop();
    this.hour = null;
    this.savedAt = null;
    this.set({ job: jobReducer(this.state.job, { kind: 'reset' }), track: NO_SONG, sheet: null });
  }

  /** Send the song up; resolves with the new upload id, or null when it failed. */
  private async send(file: File, pick: number): Promise<string | null> {
    this.stopUpload();
    const uploading = (this.uploading = new AbortController());
    // An id from before is worth nothing now; without one, a conversion in the
    // meantime is cut here instead of asking the server for a song it lost.
    this.setTrack({ uploadId: null, progress: 0, failed: false });
    try {
      const { uploadId, durationSec } = await (this.deps.upload ?? uploadTrack)(file, {
        signal: uploading.signal,
        onProgress: (progress) => {
          if (this.pickNumber === pick && this.uploading === uploading) this.setTrack({ progress });
        },
      });
      if (this.pickNumber !== pick) return null; // a newer song is on the screen
      this.setTrack({ uploadId, durationSec, progress: null });
      if (this.savedAt !== null) void keepUploadId(this.savedAt, uploadId, durationSec);
      return uploadId;
    } catch (e) {
      if (this.pickNumber !== pick) return null;
      this.setTrack({ progress: null, failed: true });
      // Not fatal: the conversion falls back to cutting in the browser.
      if ((e as { code?: string })?.code !== 'cancelled') {
        console.warn('upload failed, falling back to client-side cutting:', e);
      }
      return null;
    }
  }

  /** After a reload: the song is back before the visitor notices it was gone. */
  private async bringSongBack(socket: ReconnectingSocket) {
    const kept = await keptTrack().catch(() => null);
    // Not when the page has gone, or a song was picked in the meantime.
    if (!kept || this.socket !== socket || this.pickNumber !== 0) return;
    // Another tab has picked a song since: this tab's own is gone, and its job
    // must not be shown next to the other one. A new tab has no note and may
    // take the song as it is.
    const mine = rememberedSong();
    if (mine !== null && mine !== kept.savedAt) return;
    // The hour runs from when the song was first kept, not from this reload.
    this.own(kept.savedAt);
    const { file, uploadId, durationSec } = kept;
    this.set({ track: { ...NO_SONG, file, uploadId, durationSec, restored: true } });
    // No upload id kept (the reload hit while it was still going up): send it.
    if (!uploadId) void this.send(file, this.pickNumber);
  }
}
