// connection.mjs — per-socket message routing and the job<->socket
// subscription hub. Sockets are ephemeral (a job keeps running when its socket
// drops); job.subscribe reattaches after a reconnect and gets the full current
// state resent. A page finds its job in the same way after the server was away.
import { OUR_FAULT } from './jobs.mjs';
import { fromThisMachine, visitorOf } from './limits.mjs';
import { MSG, ERR, PROTOCOL, decodeBinaryJobFrame, parseWavHeader } from './protocol.mjs';

/** @param {{uploads: {get: (id: string) => object|null}}} deps `uploads` knows the example songs as well */
export function createConnectionHandler({ config, jobManager, uploads, limits, log }) {
  /** @type {Map<string, Set<import('ws').WebSocket>>} jobId -> sockets, never an empty set */
  const subscribers = new Map();
  /** The pages that are new enough for job.notes. @type {WeakSet<import('ws').WebSocket>} */
  const knowNotes = new WeakSet();
  /** What was counted for a job that is not over yet: "<job>/<revision>" -> {what, visitor} */
  const counted = new Map();

  const send = (ws, msg) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  };

  jobManager.on('update', (job, extra) => {
    if (job.finishedAt) settle(job);
    const subs = subscribers.get(job.id);
    if (!subs?.size) return;
    for (const ws of subs) for (const msg of stateMessages(job, extra)) send(ws, msg);
  });

  jobManager.on('notes', (job) => {
    for (const ws of subscribers.get(job.id) ?? []) sendNotes(ws, job);
  });

  /** On the grid of the code, so that nothing in the drawing moves when the code comes. */
  function sendNotes(ws, { id, revision, events, grid }) {
    if (!grid || !knowNotes.has(ws)) return;
    send(ws, {
      type: MSG.JOB_NOTES, jobId: id, revision, events, tempoBpm: grid.bpm, offsetSec: grid.start, stepsPerBar: grid.steps,
    });
  }

  /** The messages describing a job's current state (also used for resend-on-subscribe). */
  function stateMessages(job, extra = {}) {
    if (job.status === 'error') {
      return [{ type: MSG.JOB_ERROR, jobId: job.id, revision: job.revision, ...job.error }];
    }
    const status = {
      type: MSG.JOB_STATUS,
      jobId: job.id,
      revision: job.revision,
      status: job.status,
      ...(extra.message ?? job.message ? { message: extra.message ?? job.message } : {}),
      ...(extra.progress !== undefined ? { progress: extra.progress } : {}),
      ...(extra.attempt !== undefined ? { attempt: extra.attempt } : {}),
      ...(job.status === 'queued' && Number.isInteger(job.before) ? { before: job.before } : {}),
    };
    return job.status === 'done' ? [status, resultMessage(job)] : [status];
  }

  /** With the revision it was written for: a rewrite that runs or has failed has the next one. */
  const resultMessage = (job) => ({ type: MSG.JOB_RESULT, jobId: job.id, ...job.result });

  function subscribe(ws, jobId) {
    if (!subscribers.has(jobId)) subscribers.set(jobId, new Set());
    subscribers.get(jobId).add(ws);
  }

  function unsubscribe(ws) {
    for (const [jobId, sockets] of subscribers) {
      if (sockets.delete(ws) && !sockets.size) subscribers.delete(jobId);
    }
  }

  /** Selection sanity — the same limits the client-cut path enforces on the WAV. */
  function validateRange(startSec, endSec, sourceDurationSec) {
    const { minSnippetSec, maxSnippetSec, snippetToleranceSec } = config.limits;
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

  function validateWav(wav) {
    if (wav.length > config.limits.maxWavBytes) {
      return { code: ERR.PAYLOAD_TOO_LARGE, message: `audio payload exceeds ${config.limits.maxWavBytes} bytes` };
    }
    let info;
    try {
      info = parseWavHeader(wav);
    } catch (e) {
      return { code: ERR.INVALID_WAV, message: e.message };
    }
    if (info.audioFormat !== 1 || info.channels !== 1 || info.sampleRate !== 16000 || info.bitsPerSample !== 16) {
      return { code: ERR.INVALID_WAV, message: 'expected 16 kHz mono 16-bit PCM WAV' };
    }
    const { minSnippetSec, maxSnippetSec, snippetToleranceSec } = config.limits;
    if (info.durationSec < minSnippetSec - snippetToleranceSec || info.durationSec > maxSnippetSec + snippetToleranceSec) {
      return {
        code: ERR.SNIPPET_OUT_OF_RANGE,
        message: `snippet is ${info.durationSec.toFixed(2)} s — must be ${minSnippetSec}-${maxSnippetSec} s`,
      };
    }
    return null;
  }

  /** "Change this code" (codegen/edit.mjs): is it all there, and is `marked` a piece of it? */
  function validateChange({ code, prompt, marked }) {
    const wrong = (message) => ({ code: ERR.BAD_MESSAGE, message });
    if (typeof code !== 'string' || !code.trim()) return wrong('code has to be the text that is to be changed');
    if (code.length > config.limits.maxCodeChars) {
      return { code: ERR.CODE_TOO_LONG, message: `code exceeds ${config.limits.maxCodeChars} characters` };
    }
    if (typeof prompt !== 'string' || !prompt.trim()) return wrong('prompt has to say what is to be different in the code');
    if (marked === undefined) return null;
    const { from, to } = marked ?? {};
    const isPiece = Number.isInteger(from) && Number.isInteger(to) && from >= 0 && to <= code.length && code.slice(from, to).trim();
    return isPiece ? null : wrong('marked has to be a piece of the code: {from, to}');
  }

  /**
   * The only way to anything that costs money. Refuse the request when there is no
   * room for it, no money, or the visitor has had enough, and in this order: only
   * the last question counts something, and a refusal must not use up anything.
   * Whoever is not refused starts the job before anything else can happen.
   * @param {string|null} visitor null: a program of our own
   * @param {{usd: number, about: string}} [cost] not there for an example that is
   *   converted already: it costs nothing and takes nobody's place
   */
  function refused(ws, visitor, what, cost, ids) {
    const refusal = (cost ? jobManager.full(visitor, cost) : null) ?? limits.use(what, visitor);
    if (refusal) send(ws, { type: MSG.JOB_ERROR, ...ids, ...refusal });
    return refusal !== null;
  }

  /** This job was counted as a use of `what`, see refused(). */
  const count = (job, what, visitor) => counted.set(`${job.id}/${job.revision}`, { what, visitor });

  /** It is over. If it was our fault that nothing came of it, it does not count. */
  function settle(job) {
    const name = `${job.id}/${job.revision}`;
    const use = counted.get(name);
    counted.delete(name);
    if (use && OUR_FAULT.has(job.error?.code)) limits.giveBack(use.what, use.visitor);
  }

  function handleConnection(ws, req) {
    const state = { activeJobId: null, visitor: visitorOf(req), local: fromThisMachine(req) };
    if (Number(new URL(req.url, 'http://page').searchParams.get('protocol')) >= 2) knowNotes.add(ws);
    send(ws, {
      type: MSG.HELLO,
      version: config.version,
      protocol: PROTOCOL,
      transcriber: config.transcriber,
      limits: {
        maxWavBytes: config.limits.maxWavBytes,
        minSnippetSec: config.limits.minSnippetSec,
        maxSnippetSec: config.limits.maxSnippetSec,
        maxPromptChars: config.limits.maxPromptChars,
        maxCodeChars: config.limits.maxCodeChars,
      },
    });

    ws.on('close', () => unsubscribe(ws));

    // ws reports an invalid or oversized frame here and closes the connection
    // itself. Without a listener the error would end the whole process.
    ws.on('error', (e) => log.warn(`connection closed: ${e.message}`));

    ws.on('message', (data, isBinary) => {
      try {
        if (isBinary) onBinary(ws, state, data);
        else onText(ws, state, data);
      } catch (e) {
        log.warn(`connection error: ${e.message}`);
        send(ws, { type: MSG.JOB_ERROR, code: ERR.BAD_MESSAGE, message: e.message });
      }
    });
  }

  function onBinary(ws, state, data) {
    const { header, wav } = decodeBinaryJobFrame(data);
    const requestId = header.requestId;
    if (header.type !== MSG.JOB_CREATE) {
      return send(ws, { type: MSG.JOB_ERROR, requestId, code: ERR.BAD_MESSAGE, message: `unexpected binary type "${header.type}"` });
    }
    if (typeof header.prompt === 'string' && header.prompt.length > config.limits.maxPromptChars) {
      return send(ws, { type: MSG.JOB_ERROR, requestId, code: ERR.PROMPT_TOO_LONG, message: `prompt exceeds ${config.limits.maxPromptChars} characters` });
    }
    const wavProblem = validateWav(wav);
    if (wavProblem) return send(ws, { type: MSG.JOB_ERROR, requestId, ...wavProblem });

    const active = state.activeJobId && jobManager.get(state.activeJobId);
    if (active && active.status !== 'done' && active.status !== 'error') {
      return send(ws, { type: MSG.JOB_ERROR, requestId, code: ERR.JOB_BUSY, message: 'a job is already running on this connection' });
    }

    if (refused(ws, state.visitor, 'convert', jobManager.costOfConversion(), { requestId })) return;

    const job = jobManager.createJob({
      visitor: state.visitor,
      wavBuffer: Buffer.from(wav), // copy: detach from the ws frame buffer
      prompt: header.prompt,
      codegen: header.codegen, // unknown values fall back to the default
      model: header.model, // debug/beta: transcription model choice
      peakDb: header.peakDb, // debug/beta: normalization target (client-cut WAVs already applied it)
      bpmHint: Number.isFinite(header.bpmHint) ? header.bpmHint : null,
      snippet: header.snippet ?? null,
    });
    count(job, 'convert', state.visitor);
    state.activeJobId = job.id;
    subscribe(ws, job.id);
    send(ws, { type: MSG.JOB_ACCEPTED, requestId, jobId: job.id, revision: job.revision, status: job.status });
    log.info(`job ${job.id} created (${wav.length} bytes, prompt: ${header.prompt ? `${header.prompt.length} chars` : 'none'})`);
  }

  function onText(ws, state, data) {
    let msg;
    try {
      msg = JSON.parse(data.toString('utf8'));
    } catch {
      throw new Error('message is not valid JSON');
    }
    const { type, requestId, jobId } = msg;

    switch (type) {
      // A8: create a job from an already-uploaded track plus a time range. The
      // binary form (client-cut WAV) still works; this one avoids re-uploading
      // audio for every selection.
      case MSG.JOB_CREATE: {
        if (typeof msg.prompt === 'string' && msg.prompt.length > config.limits.maxPromptChars) {
          return send(ws, { type: MSG.JOB_ERROR, requestId, code: ERR.PROMPT_TOO_LONG, message: `prompt exceeds ${config.limits.maxPromptChars} characters` });
        }
        const upload = msg.uploadId ? uploads?.get(msg.uploadId) : null;
        if (!upload) {
          return send(ws, { type: MSG.JOB_ERROR, requestId, code: ERR.UPLOAD_NOT_FOUND, message: 'that upload has expired — pick the file again' });
        }

        const startSec = Number(msg.snippet?.selStartSec);
        const endSec = Number(msg.snippet?.selEndSec);
        const rangeProblem = validateRange(startSec, endSec, upload.durationSec);
        if (rangeProblem) return send(ws, { type: MSG.JOB_ERROR, requestId, ...rangeProblem });

        const active = state.activeJobId && jobManager.get(state.activeJobId);
        if (active && active.status !== 'done' && active.status !== 'error') {
          return send(ws, { type: MSG.JOB_ERROR, requestId, code: ERR.JOB_BUSY, message: 'a job is already running on this connection' });
        }

        // Who may ask for another answer than the kept one could make the server
        // pay for it, and replace it for everybody. So only a program of our own may
        // (prepare.mjs). It converts all the examples, which is more than one visitor
        // may have: it is none, and only what holds for all together holds for it.
        const own = state.local && msg.answer !== undefined;
        const visitor = own ? null : state.visitor;
        const request = {
          visitor,
          source: { uploadId: upload.id, startSec, endSec },
          prompt: msg.prompt,
          codegen: msg.codegen,
          model: msg.model, // debug/beta: transcription model choice
          peakDb: msg.peakDb, // debug/beta: normalization target for the server-side cut
          bpmHint: Number.isFinite(msg.bpmHint) ? msg.bpmHint : null,
          snippet: {
            selStartSec: startSec,
            selEndSec: endSec,
            sourceName: upload.filename,
            sourceDurationSec: upload.durationSec,
          },
        };
        const answer = jobManager.keptAnswer(request, own ? msg.answer : undefined);
        const what = answer ? 'example' : 'convert';
        if (refused(ws, visitor, what, answer ? undefined : jobManager.costOfConversion(request), { requestId })) return;

        const job = jobManager.createJob({ ...request, answer });
        if (!answer) count(job, what, visitor);
        state.activeJobId = job.id;
        subscribe(ws, job.id);
        send(ws, { type: MSG.JOB_ACCEPTED, requestId, jobId: job.id, revision: job.revision, status: job.status });
        if (answer) for (const m of stateMessages(job)) send(ws, m); // it will not change any more
        log.info(`job ${job.id} ${answer ? 'opened' : 'created'} from ${upload.id} (${startSec.toFixed(2)}–${endSec.toFixed(2)} s)`);
        return;
      }
      case MSG.JOB_REGENERATE: {
        if (typeof msg.prompt === 'string' && msg.prompt.length > config.limits.maxPromptChars) {
          return send(ws, { type: MSG.JOB_ERROR, requestId, jobId, code: ERR.PROMPT_TOO_LONG, message: `prompt exceeds ${config.limits.maxPromptChars} characters` });
        }
        const changeProblem = msg.code === undefined ? null : validateChange(msg);
        if (changeProblem) return send(ws, { type: MSG.JOB_ERROR, requestId, jobId, ...changeProblem });
        if (refused(ws, state.visitor, 'regenerate', jobManager.costOfRewrite(jobId, msg), { requestId, jobId })) return;
        try {
          const job = jobManager.regenerate(jobId, {
            prompt: msg.prompt, bpmOverride: msg.bpmOverride, codegen: msg.codegen, code: msg.code, marked: msg.marked, visitor: state.visitor,
          });
          count(job, 'regenerate', state.visitor);
          state.activeJobId = job.id;
          subscribe(ws, job.id);
          send(ws, { type: MSG.JOB_ACCEPTED, requestId, jobId: job.id, revision: job.revision, status: job.status });
        } catch (e) {
          limits.giveBack('regenerate', state.visitor); // nothing was started
          send(ws, { type: MSG.JOB_ERROR, requestId, jobId, code: e.code ?? ERR.INTERNAL, message: e.message });
        }
        return;
      }
      case MSG.JOB_CANCEL:
        return jobManager.cancel(jobId);
      // Costs nothing and counts against no limit: the answer is the whole
      // point (the page measures whether anything comes back at all).
      case MSG.PING:
        return send(ws, { type: MSG.PONG });
      case MSG.JOB_SUBSCRIBE: {
        const job = jobManager.get(jobId);
        if (!job) {
          return send(ws, { type: MSG.JOB_ERROR, requestId, jobId, code: ERR.JOB_NOT_FOUND, message: 'job not found (it may have expired)' });
        }
        // The page is holding this job again — on a new socket after a reload,
        // or on the same one after a reconnect. Subscribing never starts work
        // and never counts a conversion; it only asks for the state again.
        state.activeJobId = job.id;
        subscribe(ws, jobId);
        // While the code is written again, and when that has failed, the code
        // from before is still the visitor's.
        if (job.result && job.status !== 'done') send(ws, resultMessage(job));
        sendNotes(ws, job);
        for (const m of stateMessages(job)) send(ws, m);
        return;
      }
      default:
        throw new Error(`unknown message type "${type}"`);
    }
  }

  return { handleConnection, subscribers };
}
