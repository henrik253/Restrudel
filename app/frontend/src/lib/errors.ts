// errors.ts — every problem as one sentence a visitor understands. Both pages of
// the app take their words from here.
//
// One sentence per error code of the protocol (app/backend/src/protocol.mjs).
// The backend's own message is usually a developer sentence, so the pages
// prefer these; a code they do not know still shows that message, which is why
// every message on the wire stays a full sentence.
// `app/backend/test/error_codes.test.mjs` fails when a code has no sentence here.
const FRIENDLY: Record<string, string> = {
  disconnected: 'Lost the connection to the server — reconnecting …',
  request_lost: 'The connection broke off before the server had your selection. Convert it again.',
  payload_too_large: 'That selection is too large to send. Try a shorter snippet.',
  invalid_wav: 'The audio could not be prepared for the model. Try a different file.',
  unsupported_media: 'The server cannot read this file. Try an mp3, wav, m4a, ogg or flac.',
  snippet_out_of_range: 'The selection must be between 3 and 10 seconds.',
  prompt_too_long: 'The guidance prompt is too long (2000 characters max).',
  code_too_long: 'This code is too long to be changed in words (20000 characters max).',
  bad_message: 'The page and the server disagree about something. Reload the page and try again.',
  job_not_found: 'This job has expired on the server. Convert the selection again.',
  upload_not_found: 'The server no longer has this track — uploads are deleted after an hour. Pick the file again.',
  job_busy: 'A conversion is already running — wait for it to finish.',
  forbidden_origin: 'This page is not allowed to use the Restrudel server. Open restrudel.tech directly.',
  // Named per fault since 0.9.1: a visitor can act on "too slow" and
  // "heard nothing", not on "the transcriber failed".
  gpu_timeout: 'The transcription engine took too long for this snippet. Nothing is lost — try the same selection again.',
  gpu_failed: 'The transcription engine stopped on this snippet. Try again, or pick another part of the track.',
  nothing_heard: 'No notes were heard in this selection. Try a louder or longer part of the track.',
  transcriber_failed: 'Nothing transcribable came out of this selection. Try a clearer or longer snippet.',
  transcriber_unavailable: 'The transcription engine is not available right now.',
  llm_failed: 'The code-writing model could not be reached. Try again.',
  validation_exhausted:
    'The model could not produce valid Strudel code for this snippet. Try a different selection, or add a guidance prompt.',
  change_failed: 'This change did not work out, so your code is as it was. Try other words.',
  codegen_failed: 'The Strudel code for this snippet could not be written. Try again, or another selection.',
  codegen_unavailable: 'The code writer is not available right now.',
  cancelled: 'Conversion cancelled.',
  interrupted: 'The server broke off while it was working on this. Try it again.',
  internal: 'Something went wrong on our side. Try again in a minute.',
};

// The server's own sentence says how long to wait, so it is the better text.
const SERVER_WORDS = new Set(['rate_limited', 'server_busy', 'budget_used']);

export interface Fault {
  code: string;
  message: string;
  /** With a refusal: how long it lasts. */
  retryAfterSec?: number;
}

/** The server had to turn the visitor away: nothing is wrong with the song. */
export const isRefusal = (code: string): boolean => SERVER_WORDS.has(code);

/** The sentence for this fault, or null when there is none and only the server's own message is left. */
export const sentenceFor = ({ code, message }: Fault): string | null =>
  (SERVER_WORDS.has(code) ? message : FRIENDLY[code] ?? null);
