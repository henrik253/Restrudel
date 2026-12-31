// protocol.mjs — the WebSocket wire format. Mirrored by app/frontend/src/protocol.ts;
// keep the two in sync (the ws_smoke test exercises the format end-to-end).
//
// Text frames: JSON `{type, ...}`. Exactly one binary frame type (job.create):
//   [uint32 BE header length][UTF-8 JSON header][WAV bytes]

/**
 * What a page and a server can say to each other. Both can be older than the other: a page stays
 * open after a deploy. The page names its number in the address (`/ws?protocol=2`), the server in
 * its hello; whoever names none has 1. A new field in a message needs no new number, because
 * nobody minds a field they do not know. A new kind of message does, and is only sent to a page
 * that knows it.
 *   2 (December 2026): job.notes
 */
export const PROTOCOL = 2;

export const MSG = {
  // client -> server
  // Two forms: a binary frame carrying a client-cut WAV, or a text message
  // referencing an uploaded track ({uploadId, snippet}) — see connection.mjs.
  JOB_CREATE: 'job.create',
  // Two forms as well. Without `code` the code is written from the notes again:
  // {prompt?, codegen?, bpmOverride?}. With `code` it is that text which changes,
  // and `prompt` says how: {code, prompt, marked?: {from, to}}. `marked` is a piece
  // of it, as places in the text; no line outside of it comes back different.
  JOB_REGENERATE: 'job.regenerate',
  JOB_CANCEL: 'job.cancel',
  JOB_SUBSCRIBE: 'job.subscribe',
  // Is this socket still alive? A browser cannot send a WebSocket ping frame,
  // so the page asks in a text frame every 25 s and expects PONG back. No
  // answer means the connection died silently (a locked phone, a proxy that
  // dropped an idle socket) and the page reconnects and subscribes again.
  PING: 'ping',
  // server -> client
  PONG: 'pong',
  HELLO: 'hello',
  JOB_ACCEPTED: 'job.accepted',
  JOB_STATUS: 'job.status', // `before`: so many are in line before this one, at this moment
  // The notes are known, and the code is still being written: {events, tempoBpm, offsetSec, stepsPerBar}, as
  // the first result will have them. Protocol 2.
  JOB_NOTES: 'job.notes',
  JOB_RESULT: 'job.result',
  JOB_ERROR: 'job.error',
};

// How note events become Strudel code. Sent by the client in the job.create
// header (and in job.regenerate to switch without re-transcribing); the server
// falls back to its default for anything unrecognized. The result message
// reports the mode that actually ran, which can differ when polish falls back.
export const CODEGEN = {
  M2S_POLISH: 'm2s+polish', // our own program, then LLM readability pass
  M2S: 'm2s', // our own program alone, deterministic, no LLM
  LLM: 'llm', // step-grid description -> LLM
};

// Which transcription model the job should use (debug/beta feature).
//   auto      — the GPU worker's genre classifier routes the snippet to base
//               or fine-tuned (A10); the result reports the decision in
//               transcriber.classifier {route, predictedClass, probs, …}
//   finetuned — the deployed fine-tuned checkpoint (v2mix)
//   base      — the released base YourMT3+ checkpoint
export const MODEL_CHOICES = ['auto', 'finetuned', 'base'];
export const DEFAULT_MODEL_CHOICE = 'auto';

// Which answer job.create may have for the marked part of an example song, which
// is kept once it was converted (examples.mjs). `job.result` then says in
// `madeAt` when that was. Only a program on the server itself is asked the
// question (prepare.mjs); a page always gets the kept one.
export const ANSWER = {
  KEPT: 'kept', // the one that is there, whoever made it
  CURRENT: 'current', // the one that is there, if today's converter made it
  NEW: 'new', // none: convert it
};

export const ERR = {
  PAYLOAD_TOO_LARGE: 'payload_too_large',
  INVALID_WAV: 'invalid_wav',
  SNIPPET_OUT_OF_RANGE: 'snippet_out_of_range',
  PROMPT_TOO_LONG: 'prompt_too_long',
  CODE_TOO_LONG: 'code_too_long', // the code that is to be changed
  BAD_MESSAGE: 'bad_message',
  JOB_NOT_FOUND: 'job_not_found',
  UPLOAD_NOT_FOUND: 'upload_not_found',
  UNSUPPORTED_MEDIA: 'unsupported_media',
  JOB_BUSY: 'job_busy',
  FORBIDDEN_ORIGIN: 'forbidden_origin', // another website tried to use us (HTTP only)
  RATE_LIMITED: 'rate_limited', // too often: this visitor, or everybody together
  BUDGET_USED: 'budget_used', // no money for it: this visitor's share of the day, or all of the day or month (budget.mjs)
  SERVER_BUSY: 'server_busy', // too much at once
  // Kept for older pages: a 0.9.0-beta client knows this one and not the three
  // below. New code names the fault instead of the layer that noticed it.
  TRANSCRIBER_FAILED: 'transcriber_failed',
  TRANSCRIBER_UNAVAILABLE: 'transcriber_unavailable',
  GPU_TIMEOUT: 'gpu_timeout', // the GPU answered too late, or not at all
  GPU_FAILED: 'gpu_failed', // the GPU answered, and the answer is a failure
  NOTHING_HEARD: 'nothing_heard', // the model heard no notes in this selection
  LLM_FAILED: 'llm_failed',
  VALIDATION_EXHAUSTED: 'validation_exhausted',
  CHANGE_FAILED: 'change_failed', // no usable answer to "change this code", which stays as it was
  CODEGEN_FAILED: 'codegen_failed',
  CODEGEN_UNAVAILABLE: 'codegen_unavailable', // kept for older pages: no way needs another program any more
  CANCELLED: 'cancelled',
  INTERRUPTED: 'interrupted', // the server died twice while it worked on the job
  INTERNAL: 'internal',
};

/**
 * Can this part of a recording be converted? The same limits that hold for a snippet the browser has cut.
 * @returns {null | {code: string, message: string}} the refusal
 */
export function wrongPart(startSec, endSec, sourceDurationSec, { minSnippetSec, maxSnippetSec, snippetToleranceSec }) {
  if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || startSec < 0 || endSec <= startSec) {
    return { code: ERR.BAD_MESSAGE, message: 'snippet needs a valid selStartSec/selEndSec' };
  }
  if (endSec > sourceDurationSec + snippetToleranceSec) {
    return { code: ERR.SNIPPET_OUT_OF_RANGE, message: 'selection runs past the end of the track' };
  }
  const length = endSec - startSec;
  if (length < minSnippetSec - snippetToleranceSec || length > maxSnippetSec + snippetToleranceSec) {
    return {
      code: ERR.SNIPPET_OUT_OF_RANGE,
      message: `selection must be between ${minSnippetSec} and ${maxSnippetSec} seconds`,
    };
  }
  return null;
}

/** Decode a binary job.create frame -> {header, wav}. Throws on malformed frames. */
export function decodeBinaryJobFrame(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) throw new Error('binary frame too short');
  const headerLen = buf.readUInt32BE(0);
  if (headerLen <= 0 || 4 + headerLen > buf.length) throw new Error('bad header length');
  let header;
  try {
    header = JSON.parse(buf.subarray(4, 4 + headerLen).toString('utf8'));
  } catch {
    throw new Error('header is not valid JSON');
  }
  return { header, wav: buf.subarray(4 + headerLen) };
}

/**
 * Parse a RIFF/WAVE header -> {audioFormat, channels, sampleRate, bitsPerSample,
 * dataBytes, durationSec}. Throws on anything that is not a plain PCM WAV.
 */
export function parseWavHeader(buf) {
  if (buf.length < 44) throw new Error('too short to be a WAV');
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('not a RIFF/WAVE file');
  }
  let fmt = null;
  let dataBytes = null;
  let o = 12;
  while (o + 8 <= buf.length) {
    const id = buf.toString('ascii', o, o + 4);
    const size = buf.readUInt32LE(o + 4);
    if (id === 'fmt ' && o + 8 + 16 <= buf.length) {
      fmt = {
        audioFormat: buf.readUInt16LE(o + 8),
        channels: buf.readUInt16LE(o + 10),
        sampleRate: buf.readUInt32LE(o + 12),
        bitsPerSample: buf.readUInt16LE(o + 22),
      };
    } else if (id === 'data') {
      dataBytes = Math.min(size, buf.length - (o + 8));
    }
    o += 8 + size + (size % 2); // chunks are word-aligned
  }
  if (!fmt || dataBytes === null) throw new Error('missing fmt or data chunk');
  const bytesPerSec = fmt.sampleRate * fmt.channels * (fmt.bitsPerSample / 8);
  return { ...fmt, dataBytes, durationSec: bytesPerSec > 0 ? dataBytes / bytesPerSec : 0 };
}
