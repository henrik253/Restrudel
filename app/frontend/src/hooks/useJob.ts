// useJob.ts — owns the WebSocket and the lifecycle of the (single) active job.
// The state machine itself is lib/jobstate.ts (pure, tested); this hook is the
// wiring: socket in, actions out, and the two things that survive a reload —
// the job id (lib/keep.ts) and the subscription that claims it back.
import { useCallback, useEffect, useReducer, useRef } from 'react';
import type { CodegenMode, JobCreateHeader, ModelChoice } from '../protocol';
import { encodeJobCreate } from '../protocol';
import { ReconnectingSocket, wsUrl } from '../lib/ws';
import { initialJobState, jobReducer, keepEffect, type JobState } from '../lib/jobstate';
import { forgetJob, rememberJob, rememberedJob } from '../lib/keep';

export type { JobState } from '../lib/jobstate';

export function useJob() {
  const [state, dispatch] = useReducer(jobReducer, initialJobState);
  const socketRef = useRef<ReconnectingSocket | null>(null);
  const jobIdRef = useRef<string | null>(null);
  jobIdRef.current = state.jobId;
  // The same two things the reducer guards with, for the decision below.
  const pendingRef = useRef<string | null>(null);
  pendingRef.current = state.pendingRequestId;

  useEffect(() => {
    const socket = new ReconnectingSocket(wsUrl());
    socket.onMessage = (msg) => {
      // Writing down happens here, not in the reducer: the reducer stays pure.
      // What to write down is decided by the same module, from the same state,
      // so the note for the next reload can never name a job the screen has
      // already let go of (a job.accepted of the previous song, for instance).
      const effect = keepEffect(msg, { jobId: jobIdRef.current, pendingRequestId: pendingRef.current });
      if (effect.kind === 'remember') rememberJob({ jobId: effect.jobId });
      if (effect.kind === 'forget') forgetJob();
      dispatch({ kind: 'server', msg });
    };
    socket.onState = (s) => dispatch({ kind: 'connection', state: s });
    socket.onOpen = () => {
      // Claim the job back: after a reconnect it is the one in state, after a
      // reload the one this tab wrote down before it went away.
      const jobId = jobIdRef.current ?? rememberedJob()?.jobId ?? null;
      if (!jobId) return;
      if (!jobIdRef.current) dispatch({ kind: 'restore', jobId });
      socket.send({ type: 'job.subscribe', jobId });
    };
    socket.connect();
    socketRef.current = socket;
    return () => socket.close();
  }, []);

  /** A8: convert a range of an already-uploaded track — no audio on the wire. */
  const createJobFromUpload = useCallback((msg: {
    requestId: string; uploadId: string; prompt?: string; codegen?: CodegenMode; model?: ModelChoice;
    snippet: { selStartSec: number; selEndSec: number };
  }) => {
    const socket = socketRef.current;
    if (!socket?.isOpen) {
      dispatch({ kind: 'localError', code: 'disconnected', message: 'not connected to the server — retrying …' });
      return;
    }
    // The old job stops being ours now; its late answers are dropped by the
    // reducer, so a second song can never show the first song's code.
    dispatch({ kind: 'pending', requestId: msg.requestId });
    forgetJob();
    socket.send({ type: 'job.create', ...msg });
  }, []);

  const createJob = useCallback((header: JobCreateHeader, wav: ArrayBuffer) => {
    const socket = socketRef.current;
    if (!socket?.isOpen) {
      dispatch({ kind: 'localError', code: 'disconnected', message: 'not connected to the server — retrying …' });
      return;
    }
    dispatch({ kind: 'pending', requestId: header.requestId });
    forgetJob();
    socket.sendBinary(encodeJobCreate(header, wav));
  }, []);

  const regenerate = useCallback((opts: { prompt?: string; bpmOverride?: number; codegen?: CodegenMode }) => {
    const socket = socketRef.current;
    if (!socket?.isOpen || !jobIdRef.current) return;
    socket.send({ type: 'job.regenerate', jobId: jobIdRef.current, requestId: crypto.randomUUID(), ...opts });
  }, []);

  const cancel = useCallback(() => {
    if (jobIdRef.current) socketRef.current?.send({ type: 'job.cancel', jobId: jobIdRef.current });
    forgetJob();
  }, []);

  const reset = useCallback(() => {
    forgetJob();
    dispatch({ kind: 'reset' });
  }, []);

  return { state: state as JobState, createJob, createJobFromUpload, regenerate, cancel, reset };
}
