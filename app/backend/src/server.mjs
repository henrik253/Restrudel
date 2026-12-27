// server.mjs — HTTP (/healthz) + the /ws WebSocket endpoint. Static files are
// not served here: Vite handles them in dev, Caddy in production.
import { createServer } from 'node:http';
import process from 'node:process';
import { WebSocketServer } from 'ws';
import { Budget } from './budget.mjs';
import { configOrExit } from './config.mjs';
import { createConnectionHandler } from './connection.mjs';
import { Examples } from './examples.mjs';
import { JobManager } from './jobs.mjs';
import { fromThisMachine, RequestLimits, visitorOf } from './limits.mjs';
import { createLlmClient } from './llm/client.mjs';
import { validateStrudel } from './llm/validate.mjs';
import { createLogger } from './lib/log.mjs';
import { originAllowed } from './lib/origin.mjs';
import { ERR } from './protocol.mjs';
import { openStore } from './store.mjs';
import { createTranscriber } from './transcribe/index.mjs';
import { UploadStore } from './uploads.mjs';

/**
 * Read a request body with a cap, so a huge POST cannot exhaust RAM.
 *
 * Content-Length is checked first: browsers always send it, so an oversized
 * upload is refused before a single byte is read. The streaming check is the
 * backstop for clients that lie or use chunked encoding. Neither path destroys
 * the request — that would kill the socket before the error response reaches
 * the client, which surfaces as a confusing network failure instead of a 413.
 */
function readBody(req, maxBytes) {
  const tooLarge = () => Object.assign(
    new Error(`upload exceeds ${Math.round(maxBytes / 1e6)} MB`), { code: 'payload_too_large' },
  );

  const declared = Number.parseInt(req.headers['content-length'] ?? '', 10);
  if (Number.isFinite(declared) && declared > maxBytes) {
    req.resume(); // drain so the response can be written on a live socket
    return Promise.reject(tooLarge());
  }

  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let over = false;
    let done = false;
    const settle = (fn, value) => { if (!done) { done = true; fn(value); } };
    req.on('data', (c) => {
      if (over || done) return;
      size += c.length;
      if (size > maxBytes) {
        over = true;
        chunks.length = 0; // release what we already buffered
        settle(reject, tooLarge());
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => { if (!over) settle(resolve, Buffer.concat(chunks)); });
    req.on('error', (e) => settle(reject, e));
    // A reload or a closed tab in the middle of an upload ends the request
    // without 'end' and usually without 'error'. Without this the promise
    // never settles, and the upload slot it holds is lost for good — four
    // reloads during an upload and nobody can upload anything any more.
    req.on('close', () => {
      chunks.length = 0;
      settle(reject, Object.assign(new Error('upload was interrupted'), { code: 'upload_aborted' }));
    });
  });
}

/** Build the app without listening — tests inject their own config. */
export function createApp(config) {
  const log = createLogger('server', config.logLevel);
  const transcriber = createTranscriber(config);
  const llm = createLlmClient(config);
  const store = openStore(config, log.child('store'));
  const uploads = new UploadStore({ config, store, log: log.child('uploads') });
  const examples = new Examples({ config, store, log: log.child('examples') });
  /** Every song that a selection can be cut from. An upload has a random id, so the two never meet. */
  const songs = { get: (id) => examples.get(id) ?? uploads.get(id) };
  const limits = new RequestLimits(config.limits);
  const budget = new Budget(config.limits, { usdPerHour: config.runpod.usdPerHour });
  let uploading = 0; // uploads being received right now, each held in memory
  const jobManager = new JobManager({ config, transcriber, llm, uploads: songs, examples, store, budget, log: log.child('jobs') });

  /** Uploads are held in memory while they arrive and on disk for an hour; both are finite. */
  function noRoomForUpload(req) {
    const { enabled, parallelUploads, storedUploadBytes } = config.limits;
    if (!enabled) return null;
    const announced = Number.parseInt(req.headers['content-length'] ?? '0', 10) || 0;
    if (uploading < parallelUploads && uploads.bytes + announced <= storedUploadBytes) return null;
    return { code: 'server_busy', message: 'Too many uploads right now. Try again in a minute.', retryAfterSec: 60 };
  }

  /** Who is asking, and may they? @see lib/origin.mjs */
  const allowed = (req) => originAllowed(req.headers.origin, req.headers.host, config.allowedOrigins);

  /**
   * CORS for a caller we accept. A request without an Origin is not a browser,
   * so there is nothing to grant and `*` stays — the header only ever matters
   * inside a browser. An Origin we accept is echoed back, never `*`: `*` would
   * hand the endpoint to every page on the web.
   */
  const corsFor = (req) => {
    if (!req.headers.origin) return { 'access-control-allow-origin': '*' };
    // A refused page does not even get to read the refusal.
    return allowed(req)
      ? { 'access-control-allow-origin': req.headers.origin, vary: 'origin' }
      : { vary: 'origin' };
  };

  const server = createServer((req, res) => {
    const json = (status, body, headers = {}) => {
      res.writeHead(status, {
        ...headers,
        'content-type': 'application/json',
        // The SPA is served from a different origin in dev (Vite).
        ...corsFor(req),
      });
      res.end(JSON.stringify(body));
    };

    if (!allowed(req)) {
      log.warn(`refused ${req.method} ${req.url} from origin ${req.headers.origin}`);
      return json(403, {
        code: ERR.FORBIDDEN_ORIGIN,
        message: 'this page is not allowed to use this server',
      });
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        ...corsFor(req),
        'access-control-allow-methods': 'POST, GET, OPTIONS',
        'access-control-allow-headers': 'content-type, x-filename',
      });
      res.end();
      return;
    }

    if (req.url === '/healthz') {
      return json(200, {
        ok: true,
        version: config.version,
        transcriber: transcriber.name,
        activeJobs: jobManager.activeCount,
        uploads: uploads.count,
        examples: examples.count,
        // `memory`: a restart loses the conversions. The log says why.
        storage: store.works ? 'disk' : 'memory',
        // `failing`: the last three came to nothing, and it was our fault.
        conversions: jobManager.failing ? 'failing' : 'ok',
        // `day`, `month`: that much money is spent, so nothing new is converted.
        // Everybody can read this page, so the amounts are only for this machine.
        budget: budget.state,
        ...(fromThisMachine(req) ? { usd: budget.used } : {}),
      });
    }

    // A8: the whole track is uploaded here once, right after the user picks a
    // file; selections are cut from it server-side afterwards.
    if (req.method === 'POST' && req.url === '/api/upload') {
      const refusal = noRoomForUpload(req) ?? limits.use('upload', visitorOf(req));
      if (refusal) {
        req.resume(); // drain so the response can be written on a live socket
        const { code, message, retryAfterSec } = refusal;
        json(code === 'rate_limited' ? 429 : 503, { code, message }, { 'retry-after': String(retryAfterSec) });
        return;
      }
      uploading += 1;
      readBody(req, config.uploads.maxBytes)
        .then(async (buffer) => {
          if (!buffer.length) throw Object.assign(new Error('empty upload'), { code: 'invalid_media' });
          const filename = req.headers['x-filename']
            ? decodeURIComponent(String(req.headers['x-filename'])).slice(0, 200)
            : null;
          const entry = await uploads.save(buffer, { filename });
          if (entry.durationSec > config.uploads.maxDurationSec) {
            await uploads.delete(entry.id);
            throw Object.assign(
              new Error(`track is longer than ${Math.round(config.uploads.maxDurationSec / 60)} minutes`),
              { code: 'payload_too_large' },
            );
          }
          json(200, {
            uploadId: entry.id,
            durationSec: entry.durationSec,
            filename: entry.filename,
            bytes: entry.bytes,
            audio: entry.probe,
          });
        })
        .catch((e) => {
          const code = e.code ?? 'internal';
          // Nobody is listening any more; writing would only throw.
          if (code === 'upload_aborted' || res.writableEnded || res.destroyed) return;
          const status = code === 'payload_too_large' ? 413
            : code === 'unsupported_media' || code === 'invalid_media' ? 415 : 500;
          if (status === 500) log.warn(`upload failed: ${e.message}`);
          json(status, { code, message: e.message });
        })
        .finally(() => { uploading -= 1; });
      return;
    }

    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
  });

  // The handshake is done by hand (`noServer`) so a page we do not accept is
  // answered with a plain 403 instead of an opened socket: a WebSocket upgrade
  // has no CORS preflight, so this check is the only thing between another
  // website and our GPU budget.
  const wss = new WebSocketServer({ noServer: true, maxPayload: config.limits.maxPayloadBytes });
  const { handleConnection, subscribers } = createConnectionHandler({ config, jobManager, uploads: songs, limits, log: log.child('ws') });
  wss.on('connection', handleConnection);

  server.on('upgrade', (req, socket, head) => {
    const path = (req.url ?? '').split('?')[0];
    const refuse = (status, reason) => {
      log.warn(`refused a socket on ${path} from origin ${req.headers.origin ?? '(none)'}: ${reason}`);
      socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
      socket.destroy();
    };
    if (path !== '/ws') return refuse('404 Not Found', 'unknown path');
    if (!allowed(req)) return refuse('403 Forbidden', 'origin does not match host');
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  // The process that has the port goes on with what the last one left behind: a
  // second one, started by mistake, must not touch it. Nobody is connected yet.
  server.once('listening', () => {
    uploads.resume();
    examples.resume();
    budget.resume(store.takeKept('costs'));
    jobManager.resume(); // last: its sweep deletes what nobody has taken
  });

  /** Resolves when the work is parked or given up; then the process may end. */
  const close = async () => {
    for (const ws of wss.clients) ws.terminate();
    wss.close();
    server.close();
    await jobManager.close();
    await Promise.all([uploads.close(), transcriber.close?.()]);
    store.close();
  };
  return { server, wss, jobManager, uploads, examples, limits, budget, store, subscribers, log, close };
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop());
if (isMain) {
  const config = configOrExit();
  const app = createApp(config);
  app.server.listen(config.port, config.host, () => {
    app.log.info(`listening on ${config.host}:${app.server.address().port} (ws: /ws, transcriber: ${config.transcriber}, llm: ${config.llm.provider === 'fake' ? 'fake' : config.llm.apiKey ? 'sdk' : 'cli'})`);
  });
  // Try the sandbox once: a broken install shows up here and not with the first
  // visitor, who does not have to wait for the engine to be packed either.
  validateStrudel('s("bd")', { config }).then((check) => (check.ok
    ? app.log.info('sandbox ready')
    : app.log.error(`generated code cannot be checked, so conversions will fail: ${check.error}`)));
  // Once each: a second Ctrl-C does not wait for anything.
  const shutdown = () => {
    app.log.info('shutting down …');
    app.close().finally(() => process.exit(0));
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}
