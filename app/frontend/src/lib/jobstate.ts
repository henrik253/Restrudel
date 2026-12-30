// jobstate.ts — the job reducer, pure and free of React and the DOM so the
// guards below can be tested without a browser (app/frontend/test).
//
// The guards are the point of this module. Several answers can be in flight at
// once (a reload re-subscribes, a second song is picked while the first is
// still converting, a regenerate overtakes its own job), and the page must
// never show an answer that belongs to a job or a revision that is no longer
// the current one:
//   * job.accepted counts only for the request we are waiting for (requestId);
//   * job.status / job.result / job.error count only for the current jobId;
//   * an answer from an older revision of the same job is dropped;
//   * from the tap to the server's answer the page is already working, so a
//     double tap finds no second button to press.
import type { HelloMsg, JobAcceptedMsg, JobErrorMsg, JobNotesMsg, JobResultMsg, JobStatus, ServerMsg } from '../protocol';
import type { Fault } from './errors';

export interface JobState {
  connection: ConnectionState;
  hello: HelloMsg | null;
  jobId: string | null;
  /** The request we are waiting for; answers to any other request are ignored. */
  pendingRequestId: string | null;
  /** True between "subscribe to the job a reload left behind" and its answer. */
  restoring: boolean;
  revision: number;
  status: 'idle' | JobStatus;
  message: string | null;
  progress: number | null;
  attempt: number | null;
  /** So many are in line before this one, when the server has said so. */
  before: number | null;
  /** The notes of the job on the screen, for as long as it has no code. They stay when the code fails. */
  notes: JobNotesMsg | null;
  result: JobResultMsg | null;
  error: Fault | null;
}

export type ConnectionState = 'connecting' | 'open' | 'closed';

export const initialJobState: JobState = {
  connection: 'connecting',
  hello: null,
  jobId: null,
  pendingRequestId: null,
  restoring: false,
  revision: 0,
  status: 'idle',
  message: null,
  progress: null,
  attempt: null,
  before: null,
  notes: null,
  result: null,
  error: null,
};

export type Action =
  | { kind: 'connection'; state: ConnectionState }
  | { kind: 'server'; msg: ServerMsg }
  | { kind: 'reset' }
  /**
   * A request is on the wire; only the answer to it may claim the screen.
   * `jobId` when it is about a job we already have ("write it again").
   */
  | { kind: 'pending'; requestId: string; jobId?: string }
  /** The visitor does not want the answer any more. */
  | { kind: 'letGo' }
  /** Re-subscribing to the job a reload left behind. */
  | { kind: 'restore'; jobId: string }
  | { kind: 'localError'; code: string; message: string };

/** Work is anything the server is still doing for us — a reload must come back to it. */
export const WORKING: ReadonlySet<string> = new Set(['queued', 'cutting', 'transcribing', 'generating']);

/**
 * Is the server working for us, or about to? Two moments count that have no
 * stage of their own yet, because the convert button must not show in them:
 *   * a request without an answer: a second tap would send a second create,
 *     which the server refuses, and the first conversion would run unseen;
 *   * `restoring`, right after a reload: we know there is a job, not its stage.
 */
export function isWorking(state: Pick<JobState, 'status' | 'restoring' | 'pendingRequestId'>): boolean {
  return state.restoring || state.pendingRequestId !== null || WORKING.has(state.status);
}

/** Where somebody is who waits for the model, as far as the server says it. */
export const placeInLine = ({ before }: Pick<JobState, 'before'>): string =>
  before === null ? '' : before === 0 ? ': yours is next' : `: ${before} ${before === 1 ? 'song' : 'songs'} before yours`;

/**
 * Is this job.accepted ours? While a request is on the wire: only the answer to
 * that request. Otherwise: only an answer about the job on the screen. Anything
 * else answers a request this page has let go of ("Replace file" right after
 * the tap); its job must neither show nor be written down for a reload. Without
 * a requestId there is nothing to compare, so it counts.
 */
export function isOurs(
  msg: Pick<JobAcceptedMsg, 'requestId' | 'jobId'>,
  state: Pick<JobState, 'jobId' | 'pendingRequestId'>,
): boolean {
  if (!msg.requestId) return true;
  if (state.pendingRequestId) return msg.requestId === state.pendingRequestId;
  return msg.jobId === state.jobId;
}

/**
 * Is this error about something on the screen? One about a job: only about the
 * job on the screen. One about a request: only about the one we wait for. One
 * about neither (a message the server could not read): always.
 */
function concernsUs(
  msg: Pick<JobErrorMsg, 'requestId' | 'jobId'>,
  state: Pick<JobState, 'jobId' | 'pendingRequestId'>,
): boolean {
  if (msg.jobId) return msg.jobId === state.jobId;
  if (msg.requestId) return msg.requestId === state.pendingRequestId;
  return true;
}

/**
 * What the socket layer has to write down for this message, so that a reload
 * subscribes to the right job. The reducer cannot do it (it is pure), and the
 * hook must not decide it on its own: a job.accepted that arrives after the
 * visitor has started a second song belongs to the first song, and writing its
 * id down is exactly the bug this module's guards exist to prevent.
 */
export type KeepEffect = { kind: 'remember'; jobId: string } | { kind: 'forget' } | { kind: 'none' };

export function keepEffect(
  msg: ServerMsg,
  state: Pick<JobState, 'jobId' | 'pendingRequestId' | 'result'>,
): KeepEffect {
  if (msg.type === 'job.accepted') {
    return isOurs(msg, state) ? { kind: 'remember', jobId: msg.jobId } : { kind: 'none' };
  }
  // The job itself failed, was cancelled or is gone: not worth coming back to.
  // An error that names a request is a refusal ("not so often") and says
  // nothing about the job, so the note stays.
  if (msg.type === 'job.error' && msg.jobId && msg.jobId === state.jobId && !msg.requestId) {
    // But the result on the screen is. It is the one of the selection before, or
    // of this very job: then only writing it again has failed, and the server
    // still has the good one (unless it does not know the job at all).
    const last = state.result?.jobId;
    const gone = msg.code === 'job_not_found' && last === msg.jobId;
    return last && !gone ? { kind: 'remember', jobId: last } : { kind: 'forget' };
  }
  return { kind: 'none' };
}

export function jobReducer(state: JobState, action: Action): JobState {
  switch (action.kind) {
    case 'connection': {
      const next = { ...state, connection: action.state };
      if (action.state !== 'closed' || !state.pendingRequestId) return next;
      // The answer to a request that was on the wire will never come now. A job
      // we already have is asked for again by the next connection. A new one is
      // gone: say it and give the button back, instead of waiting for ever.
      if (state.jobId) return { ...next, pendingRequestId: null };
      return {
        ...next,
        pendingRequestId: null,
        status: 'error',
        error: {
          code: 'request_lost',
          message: 'The connection broke off before the server had your selection. Convert it again.',
        },
      };
    }
    case 'reset':
      return {
        ...state,
        jobId: null,
        pendingRequestId: null,
        restoring: false,
        revision: 0,
        status: 'idle',
        message: null,
        progress: null,
        attempt: null,
        before: null,
        notes: null,
        result: null,
        error: null,
      };
    case 'pending':
      // The old job stops being ours right here (unless the request is about
      // it): a late answer from it is an answer of a job that is not current.
      return {
        ...state,
        pendingRequestId: action.requestId,
        jobId: action.jobId ?? null,
        restoring: false,
        message: null,
        progress: null,
        attempt: null,
        before: null,
        // They are still the ones when the code is written from them once more.
        notes: action.jobId && action.jobId === state.notes?.jobId ? state.notes : null,
        error: null,
      };
    case 'letGo':
      return {
        ...state,
        // Back to the result of the selection before, when there is one.
        jobId: state.result?.jobId ?? null,
        pendingRequestId: null,
        restoring: false,
        status: state.result ? 'done' : 'idle',
        message: null,
        progress: null,
        attempt: null,
        before: null,
        notes: null,
        error: null,
      };
    case 'restore':
      return { ...state, jobId: action.jobId, restoring: true, pendingRequestId: null };
    case 'localError':
      return { ...state, status: 'error', error: { code: action.code, message: action.message } };
    case 'server': {
      const msg = action.msg;
      switch (msg.type) {
        case 'hello':
          return { ...state, hello: msg };
        case 'job.accepted': {
          if (!isOurs(msg, state)) return state;
          return {
            ...state,
            jobId: msg.jobId,
            pendingRequestId: null,
            restoring: false,
            revision: msg.revision,
            status: msg.status,
            message: null,
            progress: null,
            attempt: null,
            error: null,
          };
        }
        case 'job.status':
          if (msg.jobId !== state.jobId) return state;
          if (msg.revision < state.revision) return state; // an older revision of our job
          return {
            ...state,
            restoring: false,
            revision: msg.revision,
            status: msg.status,
            message: msg.message ?? (msg.status !== state.status ? null : state.message),
            progress: msg.progress ?? null,
            attempt: msg.attempt ?? state.attempt,
            before: msg.before ?? null,
          };
        case 'job.notes':
          return msg.jobId !== state.jobId || msg.revision < state.revision ? state : { ...state, notes: msg };
        case 'job.result':
          if (msg.jobId !== state.jobId) return state;
          if (msg.revision < state.revision) return state;
          return {
            ...state,
            restoring: false,
            revision: msg.revision,
            status: 'done',
            result: msg,
            before: null,
            notes: null,
            message: null,
            progress: null,
            attempt: null,
            error: null,
          };
        case 'job.error': {
          // The last word of a job we have let go of ("Replace file" cancels
          // it) is not this screen's business any more.
          if (!concernsUs(msg, state)) return state;
          // The job a reload asked for is gone (the server keeps one for an
          // hour): that is not an error the visitor did — the song is still
          // here, so land on "ready to convert" instead of a red banner.
          if (state.restoring && msg.code === 'job_not_found') {
            return { ...state, jobId: null, restoring: false, status: 'idle', message: null, progress: null };
          }
          return {
            ...state,
            pendingRequestId: null,
            restoring: false,
            status: 'error',
            error: { code: msg.code, message: msg.message, ...(msg.retryAfterSec && { retryAfterSec: msg.retryAfterSec }) },
            message: null,
            progress: null,
            before: null,
            notes: msg.code === 'cancelled' ? null : state.notes,
          };
        }
        default:
          return state;
      }
    }
  }
}
