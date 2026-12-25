// useJob.ts — owns the WebSocket and the lifecycle of the (single) active job.
// The state machine itself is lib/jobstate.ts (pure, tested); this hook is the
// wiring: socket in, actions out, and the two things that survive a reload —
// the job id (lib/keep.ts) and the subscription that claims it back.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CodegenMode, JobCreateHeader, ModelChoice } from '../protocol';
import { encodeJobCreate } from '../protocol';
import { ReconnectingSocket, wsUrl } from '../lib/ws';
import { initialJobState, isOurs, jobReducer, keepEffect, type Action, type JobState } from '../lib/jobstate';
import { forgetJob, rememberJob, rememberedJob } from '../lib/keep';

export type { JobState } from '../lib/jobstate';

export function useJob() {
  const [state, setState] = useState<JobState>(initialJobState);
  // The state as it is now, not as it was when React last drew the page. Socket
  // messages arrive between two drawings, and "is this answer ours?" must not
  // be decided with the state of the last one.
  const now = useRef<JobState>(initialJobState);
  const act = useCallback((action: Action) => {
    now.current = jobReducer(now.current, action);
    setState(now.current);
  }, []);
  const socketRef = useRef<ReconnectingSocket | null>(null);

  useEffect(() => {
    const socket = new ReconnectingSocket(wsUrl());
    socket.onMessage = (msg) => {
      if (msg.type === 'job.accepted' && !isOurs(msg, now.current)) {
        // The answer to a request this page has let go of. Nobody will look at
        // the result, so nobody should wait for that job or pay for it.
        socket.send({ type: 'job.cancel', jobId: msg.jobId });
        return;
      }
      // Writing down happens here, not in the reducer: the reducer stays pure.
      // What to write down is decided by the same module, from the same state,
      // so the note for the next reload can never name a job the screen has
      // already let go of.
      const effect = keepEffect(msg, now.current);
      if (effect.kind === 'remember') rememberJob({ jobId: effect.jobId });
      if (effect.kind === 'forget') forgetJob();
      act({ kind: 'server', msg });
    };
    socket.onState = (s) => act({ kind: 'connection', state: s });
    socket.onOpen = () => {
      // Claim the job back: after a reconnect it is the one in state, after a
      // reload the one this tab wrote down before it went away. With a result
      // on the screen and no job, there is nothing to claim: the new request
      // was lost with the old connection, and the page says so.
      const { jobId: current, result } = now.current;
      const jobId = current ?? (result ? null : rememberedJob()?.jobId ?? null);
      if (!jobId) return;
      if (!current) act({ kind: 'restore', jobId });
      socket.send({ type: 'job.subscribe', jobId });
    };
    socket.connect();
    socketRef.current = socket;
    return () => socket.close();
  }, [act]);

  /** The open socket, or null after telling the visitor that there is none. */
  const connected = useCallback((): ReconnectingSocket | null => {
    const socket = socketRef.current;
    if (socket?.isOpen) return socket;
    act({ kind: 'localError', code: 'disconnected', message: 'not connected to the server — retrying …' });
    return null;
  }, [act]);

  /** A8: convert a range of an already-uploaded track — no audio on the wire. */
  const createJobFromUpload = useCallback((msg: {
    requestId: string; uploadId: string; prompt?: string; codegen?: CodegenMode; model?: ModelChoice;
    peakDb?: number;
    snippet: { selStartSec: number; selEndSec: number };
  }) => {
    const socket = connected();
    if (!socket) return;
    // The old job stops being ours now; its late answers are dropped by the
    // reducer, so a second song can never show the first song's code.
    act({ kind: 'pending', requestId: msg.requestId });
    socket.send({ type: 'job.create', ...msg });
  }, [act, connected]);

  const createJob = useCallback((header: JobCreateHeader, wav: ArrayBuffer) => {
    const socket = connected();
    if (!socket) return;
    act({ kind: 'pending', requestId: header.requestId });
    socket.sendBinary(encodeJobCreate(header, wav));
  }, [act, connected]);

  const regenerate = useCallback((opts: { prompt?: string; bpmOverride?: number; codegen?: CodegenMode }) => {
    // The result on the screen is what gets written again, also when a newer
    // selection has failed in the meantime.
    const jobId = now.current.result?.jobId ?? now.current.jobId;
    if (!jobId) return;
    const socket = connected();
    if (!socket) return;
    const requestId = crypto.randomUUID();
    act({ kind: 'pending', requestId, jobId });
    socket.send({ type: 'job.regenerate', jobId, requestId, ...opts });
  }, [act, connected]);

  const cancel = useCallback(() => {
    const { jobId, pendingRequestId } = now.current;
    if (jobId && !pendingRequestId) {
      socketRef.current?.send({ type: 'job.cancel', jobId });
      return;
    }
    // The server has not named the job yet. When it does, the answer is not
    // ours any more, and the job is cancelled then (see onMessage).
    act({ kind: 'letGo' });
  }, [act]);

  const reset = useCallback(() => {
    forgetJob();
    act({ kind: 'reset' });
  }, [act]);

  return { state, createJob, createJobFromUpload, regenerate, cancel, reset };
}
