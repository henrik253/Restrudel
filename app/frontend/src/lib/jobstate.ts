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
//   * an answer from an older revision of the same job is dropped.
import type { HelloMsg, JobResultMsg, JobStatus, ServerMsg } from '../protocol';

export interface JobState {
  connection: ConnectionState;
  hello: HelloMsg | null;
  jobId: string | null;
  /** The create we are waiting for; answers of any other request are ignored. */
  pendingRequestId: string | null;
  /** True between "subscribe to the job a reload left behind" and its answer. */
  restoring: boolean;
  revision: number;
  status: 'idle' | JobStatus;
  message: string | null;
  progress: number | null;
  attempt: number | null;
  result: JobResultMsg | null;
  error: { code: string; message: string } | null;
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
  result: null,
  error: null,
};

export type Action =
  | { kind: 'connection'; state: ConnectionState }
  | { kind: 'server'; msg: ServerMsg }
  | { kind: 'reset' }
  /** A create is on the wire; only its requestId may claim the next job. */
  | { kind: 'pending'; requestId: string }
  /** Re-subscribing to the job a reload left behind. */
  | { kind: 'restore'; jobId: string }
  | { kind: 'localError'; code: string; message: string };

/** Work is anything the server is still doing for us — a reload must come back to it. */
export const WORKING: ReadonlySet<string> = new Set(['queued', 'cutting', 'transcribing', 'generating']);

/**
 * Is the server working on this job? `restoring` counts: right after a reload
 * we know there is a job but not yet which stage it is in, and the page must
 * not show the convert button in that blink.
 */
export function isWorking(state: Pick<JobState, 'status' | 'restoring'>): boolean {
  return state.restoring || WORKING.has(state.status);
}

/**
 * Does this answer belong to the create we are waiting for? Only a job.accepted
 * that answers the current request may become the current job — and may be
 * written down for the next reload. Without the requestId there is nothing to
 * compare (older servers, and job.subscribe answers), so it counts.
 */
export function answersCurrentRequest(requestId: string | undefined, pendingRequestId: string | null): boolean {
  return !(pendingRequestId && requestId && requestId !== pendingRequestId);
}

/**
 * What the socket layer has to write down for this message, so that a reload
 * subscribes to the right job. The reducer cannot do it (it is pure), and the
 * hook must not decide it on its own: a job.accepted that arrives after the
 * visitor has started a second song belongs to the first song, and writing its
 * id down is exactly the bug this module's guards exist to prevent.
 */
export type KeepEffect = { kind: 'remember'; jobId: string } | { kind: 'forget' } | { kind: 'none' };

export function keepEffect(msg: ServerMsg, state: Pick<JobState, 'jobId' | 'pendingRequestId'>): KeepEffect {
  if (msg.type === 'job.accepted') {
    if (!answersCurrentRequest(msg.requestId, state.pendingRequestId)) return { kind: 'none' };
    return { kind: 'remember', jobId: msg.jobId };
  }
  // A failed, refused or cancelled job is not worth coming back to.
  if (msg.type === 'job.error' && (!msg.jobId || msg.jobId === state.jobId)) return { kind: 'forget' };
  return { kind: 'none' };
}

export function jobReducer(state: JobState, action: Action): JobState {
  switch (action.kind) {
    case 'connection':
      return { ...state, connection: action.state };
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
        result: null,
        error: null,
      };
    case 'pending':
      // The old job stops being ours right here: a late answer from it is now
      // an answer of a job that is no longer current.
      return { ...state, pendingRequestId: action.requestId, jobId: null, restoring: false, error: null };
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
          // Only the request we are waiting for may become the current job.
          if (!answersCurrentRequest(msg.requestId, state.pendingRequestId)) return state;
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
          };
        case 'job.result':
          if (msg.jobId !== state.jobId) return state;
          if (msg.revision < state.revision) return state;
          return {
            ...state,
            restoring: false,
            revision: msg.revision,
            status: 'done',
            result: msg,
            message: null,
            progress: null,
            attempt: null,
            error: null,
          };
        case 'job.error': {
          if (!answersCurrentRequest(msg.requestId, state.pendingRequestId)) return state;
          if (msg.jobId && state.jobId && msg.jobId !== state.jobId) return state;
          // A job we have let go of ("Replace file" cancels it): its last word
          // is not this screen's business any more.
          if (msg.jobId && !state.jobId && !state.pendingRequestId) return state;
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
            error: { code: msg.code, message: msg.message },
            message: null,
            progress: null,
          };
        }
        default:
          return state;
      }
    }
  }
}
