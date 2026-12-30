// protocol.ts — the WebSocket wire format. Mirror of app/backend/src/protocol.mjs;
// keep the two in sync (the backend's ws_smoke test exercises the format).

/**
 * What this page can hear (see PROTOCOL in protocol.mjs). It says so in the address of its socket, because the
 * server can be older than the page, or newer: a page stays open after a deploy. An older server overlooks it.
 */
export const PROTOCOL = 2;

// 'cutting' only occurs on the A8 upload path (the server slices the snippet).
export type JobStatus = 'queued' | 'cutting' | 'transcribing' | 'generating' | 'done' | 'error';

export interface NoteEvent {
  onset: number;
  duration: number;
  pitch: number;
  velocity: number;
  channel: 'drums' | 'pitched';
  /** GM program, when the transcriber knows it (the GPU worker does). */
  program?: number;
}

/**
 * How note events become Strudel code. The names are older than the program that writes it now:
 *   m2s+polish — our own program, then an LLM readability/style pass (default)
 *   m2s        — our own program alone: deterministic, no LLM
 *   llm        — step-grid description straight to the LLM
 */
export type CodegenMode = 'm2s+polish' | 'm2s' | 'llm';

export const CODEGEN_MODES: { value: CodegenMode; label: string; hint: string }[] = [
  { value: 'm2s+polish', label: 'Convert + polish', hint: 'Deterministic conversion, then AI cleanup and your guidance' },
  { value: 'm2s', label: 'Convert only', hint: 'Faithful and fast, no AI — machine-flavoured code' },
  { value: 'llm', label: 'AI from scratch', hint: 'The AI writes the pattern from the note grid' },
];

/**
 * Debug/beta: which transcription checkpoint the GPU worker loads.
 *   auto      — the worker's genre classifier routes the snippet (A10)
 *   finetuned — the deployed fine-tuned checkpoint (v2mix)
 *   base      — the released base YourMT3+ (acoustic specialist)
 */
export type ModelChoice = 'auto' | 'finetuned' | 'base';

export const MODEL_CHOICES: { value: ModelChoice; label: string; hint: string }[] = [
  { value: 'auto', label: 'Auto', hint: 'A genre classifier picks base or fine-tuned per snippet' },
  { value: 'finetuned', label: 'Fine-tuned (v2mix)', hint: 'Trained on synth timbres — best for electronic music' },
  { value: 'base', label: 'Base YourMT3+', hint: 'The stock model — best for acoustic/classical material' },
];

/**
 * The genre router's verdict for an 'auto' job. Routing is a tau rule, not
 * argmax: base wins only when P(classic) + P(acoustic_band) > tau.
 */
export interface ClassifierDecision {
  route: 'finetuned' | 'base';
  /** argmax class, e.g. 'electronic' — what the router heard. */
  predictedClass?: string;
  probs?: Record<string, number>;
  /** P(classic) + P(acoustic_band), compared against tau. */
  pBase?: number;
  tau?: number;
  crops?: number;
  /** Present when the router could not run (e.g. base checkpoint missing). */
  error?: string;
}

export interface HelloMsg {
  type: 'hello';
  version: string;
  /** What the server can say. Not there: 1, a server from before December 2026. */
  protocol?: number;
  /** The name of the model that listens (models.mjs). */
  transcriber: string;
  limits: {
    maxWavBytes: number;
    minSnippetSec: number;
    maxSnippetSec: number;
    maxPromptChars: number;
    /** Code that is to be changed. Not there: a server that cannot do it yet. */
    maxCodeChars?: number;
  };
}

export interface JobAcceptedMsg {
  type: 'job.accepted';
  requestId?: string;
  jobId: string;
  revision: number;
  status: JobStatus;
}

export interface JobStatusMsg {
  type: 'job.status';
  jobId: string;
  revision: number;
  status: JobStatus;
  message?: string;
  progress?: number;
  attempt?: number;
  /** While it is queued: so many are in line before it, at this moment. */
  before?: number;
}

/** The notes are known, and the code is still being written. With the grid that the code will have. Protocol 2. */
export interface JobNotesMsg extends Pick<JobResultMsg, 'jobId' | 'revision' | 'events' | 'tempoBpm' | 'offsetSec' | 'stepsPerBar'> {
  type: 'job.notes';
}

export interface JobResultMsg {
  type: 'job.result';
  jobId: string;
  revision: number;
  code: string;
  /** The code from before the polish (absent for the pure-LLM path) — debug analytics. */
  rawCode?: string;
  /** The mode that ACTUALLY ran — differs from the request when polish fell back. */
  codegen: CodegenMode;
  /** The tempo of the code. The notes have a say in it, so it is not always the one that the transcriber heard. */
  tempoBpm: number;
  /** The second of the part in which the code begins. Before 0 when the part begins between two beats. Not there: 0. */
  offsetSec?: number;
  /** How many steps a bar of the code has: 12, 16, 24 or 32. Not there: 16. */
  stepsPerBar?: number;
  events: NoteEvent[];
  describeText?: string;
  attempts?: number;
  llm?: { model: string; source: 'sdk' | 'cli' | 'fake' | 'stub' };
  meta?: {
    /** Who wrote the code from the notes: "own" program, "llm", or in answers from before 2027 "m2s". */
    codegen?: string;
    requestedMode?: CodegenMode;
    polished?: boolean;
    /** The AI was to clean the code up, and this is the code without that: why, in a sentence for the visitor. */
    polishSkipped?: string;
    /** How the clean-up ended, in one word: "same", "repaired", "notes_changed" … */
    cleanUp?: string;
    voiceCount?: number;
    drumVoices?: number;
    validated?: boolean;
    /** What the transcriber or the visitor has `said` about the tempo, and what the notes made of it, in one word. */
    tempo?: { said: number; fixed: boolean; heard: string; clear: number };
  };
  /** Which transcriber/checkpoint actually processed the snippet. */
  transcriber?: {
    adapter?: string;
    modelVersion?: string | null;
    modelChoice?: ModelChoice;
    /** Present on 'auto' jobs when the transcriber ran the genre router. */
    classifier?: ClassifierDecision;
  };
  timings: { cutMs?: number; transcribeMs?: number; generateMs?: number };
  /**
   * The code before was changed in words, and with these. Not there when it was written from the notes.
   * `notes`: whether it still plays the same ones, in a sentence. Not there when nobody can say that.
   */
  change?: { wish: string; notes?: string };
  /** An example that somebody else has converted before: when that was (ms). */
  madeAt?: number;
}

export interface JobErrorMsg {
  type: 'job.error';
  requestId?: string;
  jobId?: string;
  revision?: number;
  code: string;
  message: string;
  /** With a refusal, when waiting helps. */
  retryAfterSec?: number;
}

export type ServerMsg = HelloMsg | JobAcceptedMsg | JobStatusMsg | JobNotesMsg | JobResultMsg | JobErrorMsg;

export interface JobCreateHeader {
  requestId: string;
  prompt?: string;
  codegen?: CodegenMode;
  /** Debug/beta: transcription model override. */
  model?: ModelChoice;
  /** Debug/beta: target peak (dBFS, −24…0) for snippet normalization; default −1. */
  peakDb?: number;
  bpmHint?: number;
  snippet: {
    selStartSec: number;
    selEndSec: number;
    sourceName?: string;
    sourceDurationSec?: number;
  };
}

/** Once more, without the GPU: written from the notes again, or with `code` that text, changed as `prompt` says. */
export interface JobRegenerate {
  prompt?: string;
  codegen?: CodegenMode;
  bpmOverride?: number;
  code?: string;
  /** A piece of `code`, as places in the text. No line outside of it comes back different. */
  marked?: { from: number; to: number };
}

/** Frame a binary job.create message: [u32 BE header length][JSON header][WAV bytes]. */
export function encodeJobCreate(header: JobCreateHeader, wav: ArrayBuffer): ArrayBuffer {
  const json = new TextEncoder().encode(JSON.stringify({ type: 'job.create', ...header }));
  const frame = new Uint8Array(4 + json.length + wav.byteLength);
  new DataView(frame.buffer).setUint32(0, json.length, false);
  frame.set(json, 4);
  frame.set(new Uint8Array(wav), 4 + json.length);
  return frame.buffer;
}
