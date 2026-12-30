// server.ts — the Restrudel server as the converter of this page. All rules
// (what is sent, what survives a reload, whose answer counts) are those of
// the earlier page: lib/conversion.ts. Here they are only put into the words and
// the form this page works with.
import { markedIn } from '../examples.ts';
import { Conversion, type ConversionState } from '../lib/conversion.ts';
import { sentenceFor, type Fault } from '../lib/errors.ts';
import { isWorking, placeInLine } from '../lib/jobstate.ts';
import type { Part } from '../lib/keep.ts';
import { codeOf, redoes, undoes } from '../lib/versions.ts';
import { apiUrl } from '../lib/upload.ts';
import { DEFAULT_PEAK_DB } from '../lib/wav.ts';
import type { JobNotesMsg, JobResultMsg } from '../protocol.ts';
import type { Choices, Converter, ConverterState, Piece } from './converter.ts';
import { detailsOf, type Details } from './details.ts';
import { drawn, played } from './score.ts';

const STEPS = { cutting: 0, transcribing: 1, generating: 2 } as const;
const percent = (x: number) => `${Math.round(100 * x)} %`;

/** On this page one marks a part. */
const WORDS: Record<string, string> = {
  nothing_heard: 'No clear notes in this part. Try another one.',
  transcriber_failed: 'No clear notes in this part. Try another one.',
  snippet_out_of_range: 'The part must be between 3 and 10 seconds long.',
  payload_too_large: 'This part is too large to send. Mark a shorter one.',
  invalid_wav: 'The sound of this part could not be read. Try another file.',
  gpu_timeout: 'This part took too long. Nothing is lost: try it again.',
  gpu_failed: 'Listening broke off at this part. Try it again, or mark another one.',
  validation_exhausted: 'No code that plays came out of this part. Try another one.',
  codegen_failed: 'No code that plays came out of this part. Try it again, or mark another one.',
  request_lost: 'The connection broke off before the server had your part. Try it again.',
  job_not_found: 'The server has forgotten this conversion. Try it again.',
  upload_not_found: 'The server has forgotten this song. Choose the file again.',
  job_busy: 'Something of yours is still being made. Try it again when that is done.',
  prompt_too_long: 'Your wish is too long. Say it in fewer words.',
  disconnected: 'There is no connection to the server. Try it again in a moment.',
  wish_lost: 'The connection broke off before the server had your wish. Try it again.',
};
/** The same when it is about the code on the sheet: nothing has happened to it, and that is what one wants to know. */
const WITH_CODE: Record<string, string> = {
  llm_failed: 'The AI could not be reached, so your code is as it was. Try it again.',
  interrupted: 'The server broke off in the middle, so your code is as it was. Try it again.',
  validation_exhausted: 'No code that plays came out of it, so yours is as it was. Try it again, or another way.',
  codegen_failed: 'No code that plays came out of it, so yours is as it was. Try it again, or another way.',
  job_not_found: 'The server keeps a song for an hour and has forgotten this one. Your code is still here, so copy it.',
};
/** The server has no money for anything new, and says until when. This is what costs nothing. */
const STILL = {
  song: 'All pieces of the library still open.',
  code: 'You can still type into it yourself.',
};
const noMoney = (fault: Fault) => fault.code === 'budget_used';
/** What its health check calls the limit that is reached, for whoever has not asked for anything yet. */
const USED_UP: Partial<Record<string, string>> = {
  day: 'This free demo has no money left for today, so nothing new can be converted right now.',
  month: 'This free demo has no money left for this month, so nothing new can be converted right now.',
};
const health = async (): Promise<{ budget?: string }> =>
  (await fetch(apiUrl('/healthz'), { cache: 'no-store', signal: AbortSignal.timeout(3000) })).json();
const HOUR = 3_600_000;

const inWords = (fault: Fault, withCode: boolean) => {
  const said =
    (withCode ? WITH_CODE[fault.code] : undefined) ??
    WORDS[fault.code] ??
    sentenceFor(fault) ??
    `Something went wrong. ${fault.message}`.trim();
  return noMoney(fault) ? `${said} ${withCode ? STILL.code : STILL.song}` : said;
};

/** Is this job the one whose code lies on the sheet? */
const onSheet = ({ jobId, result }: ConversionState['job']) => result !== null && result.jobId === jobId;

/** What is awaited while none of the three steps is running. */
function awaited({ job, track, repairing, preparing }: ConversionState): string | null {
  if (repairing) return `Sending your song again, ${percent(track.progress ?? 0)}`;
  if (preparing) return null;
  if (job.restoring) return 'Looking for your conversion';
  if (job.pendingRequestId) return 'Asking the server';
  if (job.status === 'queued') return `Waiting for a free place${placeInLine(job)}`;
  return null;
}

/** The server says "done" one message before it sends the result, and "failed" one before the reason. */
function almostOver({ status, jobId, revision, result, error }: ConversionState['job']): boolean {
  if (status === 'done') return result?.jobId !== jobId || result!.revision < revision;
  return status === 'error' && !error;
}

export class Server implements Converter {
  private readonly conversion: Conversion;
  private asked: Part | null = null;
  /** The same, until it is on its way, or it is known what kept it from going. */
  private starting: Part | null = null;
  /** A problem from before anything was sent. */
  private own: Fault | null = null;
  private lastFault: Fault | null = null;
  private problem: ConverterState['problem'] = null;
  private piece: Piece | null = null;
  /** The same before its code is there. */
  private notes: Piece | null = null;
  private explained: JobResultMsg | null = null;
  private details: Details | null = null;
  private listeners: (() => void)[] = [];
  private readonly health: typeof health;
  /** The last refusal for want of money. */
  private refused: { problem: NonNullable<ConverterState['problem']>; until: number } | null = null;

  constructor(conversion = new Conversion(), ask = health) {
    this.conversion = conversion;
    this.health = ask;
  }

  get shortest() {
    return this.conversion.getState().job.hello?.limits.minSnippetSec ?? 3;
  }
  get longest() {
    return this.conversion.getState().job.hello?.limits.maxSnippetSec ?? 10;
  }
  get longestWish() {
    return this.conversion.getState().job.hello?.limits.maxPromptChars;
  }

  open = () => {
    this.conversion.subscribe(() => this.tell());
    this.conversion.open();
  };

  subscribe = (listener: () => void) => void this.listeners.push(listener);

  /**
   * The health check knows what all visitors together have used. That one of them has used a share of their own, the
   * server says only when it refuses something, so that is remembered here. For an hour at most: it says how long to
   * wait, and after that it would be wrong.
   */
  refuses = async (): Promise<ConverterState['problem']> => {
    if (this.refused && Date.now() < this.refused.until) return this.refused.problem;
    const { budget } = await this.health().catch(() => ({ budget: undefined }));
    const said = USED_UP[budget ?? ''];
    return said ? { text: `${said} ${STILL.song}`, library: true } : null;
  };

  pick = (file: File, known: string | null = null) => {
    this.own = this.asked = this.starting = null;
    this.conversion.pick(file, known);
  };

  convert = (part: Part, sound: AudioBuffer, { wish, way, model, level }: Choices = {}) => {
    this.own = null;
    this.asked = this.starting = part;
    void this.conversion
      .convert({
        selection: part,
        prompt: wish,
        codegen: way ?? 'm2s+polish',
        model: model ?? 'auto',
        peakDb: level ?? DEFAULT_PEAK_DB,
        audioBuffer: sound,
        maxWavBytes: this.conversion.getState().job.hello?.limits.maxWavBytes ?? 700_000,
      })
      .then((problem) => {
        if (this.starting !== part) return; // another song in the meantime
        this.starting = null;
        this.own = problem;
        this.tell();
      });
  };

  stop = () => this.conversion.cancel();

  type = (code: string) => this.conversion.type(code);
  undo = () => this.conversion.undo();
  redo = () => this.conversion.redo();
  put = (name: string, code: string) => this.conversion.put(name, code);

  change = (wish: string, marked?: { from: number; to: number }) => {
    this.own = null;
    this.conversion.change(wish, marked);
  };

  rewrite = ({ bpm, way }: Parameters<NonNullable<Converter['rewrite']>>[0]) => {
    this.own = null;
    if (!isWorking(this.conversion.getState().job)) this.conversion.regenerate({ bpmOverride: bpm, codegen: way });
  };

  finish = () => {
    this.own = null;
    if (!isWorking(this.conversion.getState().job)) this.conversion.finish();
  };

  forget = async (every = false) => {
    this.own = this.asked = this.starting = null;
    if (every) await this.conversion.forgetEverySong();
    else this.conversion.replace();
  };

  getState = (): ConverterState => {
    const state = this.conversion.getState();
    const { job, track, sheet, repairing, preparing } = state;
    const busy = isWorking(job) || almostOver(job);
    const changing = busy && onSheet(job);
    const working = (busy && !changing) || repairing || preparing || this.starting !== null;
    const said = awaited(state);
    const step = preparing ? 0 : said ? null : (STEPS[job.status as keyof typeof STEPS] ?? null);
    return {
      connected: job.connection === 'open',
      file: track.file,
      sending: track.progress,
      working,
      changing,
      part: this.asked ?? (job.jobId ? this.conversion.partOf(job.jobId) : null),
      marked: markedIn(track.uploadId),
      step: working ? step : null,
      said: changing ? (sheet?.wish ? 'Changing the code' : 'Writing the code once more') : said,
      problem: this.problemOf(this.own ?? (repairing ? null : job.error), onSheet(job)),
      // In this order: the piece that has got its code is the one whose notes were there.
      piece: (this.piece = this.pieceOf(job.result)),
      notes: (this.notes = this.pieceOf(job.notes)),
      code: sheet && codeOf(sheet.history),
      undo: sheet && undoes(sheet.history),
      redo: sheet && redoes(sheet.history),
      words: job.hello?.limits.maxCodeChars !== undefined,
      wish: sheet?.wish ?? null,
      details: this.detailsOf(job.result),
      stage: job.restoring
        ? 'restoring'
        : job.pendingRequestId
          ? 'sending'
          : isWorking(job)
            ? job.status
            : track.progress !== null
              ? 'uploading'
              : job.result
                ? 'result'
                : track.file
                  ? 'loaded'
                  : 'idle',
      job: job.jobId ?? '',
    };
  };

  private tell() {
    for (const listener of this.listeners) listener();
  }

  /** One object for one problem: the page shows every problem once. */
  private problemOf(fault: Fault | null, withCode: boolean) {
    // The visitor has pressed "Stop" and knows it.
    const shown = fault?.code === 'cancelled' ? null : fault;
    if (shown !== this.lastFault) {
      this.lastFault = shown;
      this.problem = shown && { text: inWords(shown, withCode), library: noMoney(shown) && !withCode };
      if (this.problem?.library)
        this.refused = {
          problem: this.problem,
          until: Date.now() + Math.min(HOUR, (shown?.retryAfterSec ?? 0) * 1000),
        };
    }
    return this.problem;
  }

  /**
   * One object for one conversion. When its code is changed or written again the
   * notes stay what they are, and so do the picture and the music, and the same is
   * so when its first code comes to the notes. Only another tempo, or another
   * beginning, puts them on another grid.
   */
  private pieceOf(from: JobResultMsg | JobNotesMsg | null): Piece | null {
    if (!from) return null;
    const { jobId, events, tempoBpm, offsetSec = 0 } = from;
    const id = `${jobId}/${tempoBpm}`;
    const known = [this.piece, this.notes].find((p) => p?.id === id && Math.abs((p.start ?? 0) - offsetSec) < 0.01);
    if (known) return known;
    const ready = 'madeAt' in from && from.madeAt !== undefined;
    if (!ready) this.refused = null; // there is money again
    const end = Math.max(1, ...events.map((e) => e.onset + e.duration));
    const part = this.conversion.partOf(jobId) ?? { start: 0, end };
    return {
      id,
      job: jobId,
      part,
      start: offsetSec,
      drawn: drawn(events, tempoBpm, from),
      heard: played(events, part.end - part.start, tempoBpm),
      written: null,
      ready,
    };
  }

  private detailsOf(result: JobResultMsg | null) {
    if (result !== this.explained) {
      this.explained = result;
      this.details = result && detailsOf(result);
    }
    return this.details;
  }
}
