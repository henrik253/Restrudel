// prepare.mjs — `npm run examples`: have the examples converted, so that they
// open at once for every visitor (examples.mjs).
//
//   npm run examples                       those that have no answer yet, or one from an older converter
//   npm run examples -- --again            all of them
//   npm run examples -- --again fur-elise  … or only this one
//
// Asks the running server for each of them. A conversion here costs what every
// conversion costs, about a cent or two, and the limits for all visitors together
// hold for it too. It has no share like a visitor (connection.mjs), so many
// examples can take much of a day: it says at the end how much that is.
// deploy/setup_server.sh calls it. It ends with 1 when an example has no answer of
// today's converter, for whatever reason.
import { once } from 'node:events';
import { parseArgs } from 'node:util';
import WebSocket from 'ws';

import { inDollars } from './budget.mjs';
import { configOrExit } from './config.mjs';
import { Examples, USUAL } from './examples.mjs';
import { ANSWER, MSG } from './protocol.mjs';

/** A cold GPU needs minutes. Longer than this, and something is wrong. */
const PATIENCE_MS = 10 * 60_000;

/**
 * Ask for one example.
 * @returns {Promise<{ok: boolean, text: string}>} what came of it, in a few words
 */
export async function prepare(url, { id, part }, answer, { patienceMs = PATIENCE_MS } = {}) {
  const began = Date.now();
  const ws = new WebSocket(url);
  ws.on('error', () => {}); // the connection closes then, and that is what counts
  const timer = setTimeout(() => ws.terminate(), patienceMs);
  let kept = false;
  try {
    await once(ws, 'open');
    ws.send(JSON.stringify({
      type: MSG.JOB_CREATE,
      ...USUAL,
      uploadId: id,
      answer,
      snippet: { selStartSec: part[0], selEndSec: part[1] },
    }));
    for await (const [data] of messages(ws)) {
      const msg = JSON.parse(data.toString());
      if (msg.type === MSG.JOB_ERROR) return { ok: false, text: `failed: ${msg.message} [${msg.code}]` };
      if (msg.type === MSG.JOB_ACCEPTED) kept = msg.status === 'done';
      if (msg.type !== MSG.JOB_RESULT) continue;
      if (kept) return { ok: true, text: 'was there already' };
      const took = `converted in ${((Date.now() - began) / 1000).toFixed(1)} s`;
      return msg.codegen === USUAL.codegen
        ? { ok: true, text: took }
        : { ok: false, text: `${took}, but not kept: ${msg.meta?.polishSkipped ?? 'Only half of it worked.'} The server's log says more.` };
    }
    return { ok: false, text: Date.now() - began < patienceMs ? 'the server closed the connection' : 'no answer, given up' };
  } catch (e) {
    return { ok: false, text: `no connection to ${url}: ${e.message || e.code}` };
  } finally {
    clearTimeout(timer);
    ws.terminate();
  }
}

/** Every message of the socket, until it closes. */
async function* messages(ws) {
  const inbox = [];
  let wake = () => {};
  ws.on('message', (...args) => { inbox.push(args); wake(); });
  ws.once('close', () => { inbox.push(null); wake(); });
  for (;;) {
    while (!inbox.length) await new Promise((resolve) => { wake = resolve; });
    const next = inbox.shift();
    if (!next) return;
    yield next;
  }
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop());
if (isMain) {
  const { values, positionals } = parseArgs({ options: { again: { type: 'boolean', default: false } }, allowPositionals: true });
  const config = configOrExit();
  const { songs, leftOut } = new Examples({ config, log: { warn: (text) => console.error(text) } });
  const names = songs.map((song) => song.id.replace('example:', ''));
  const unknown = positionals.filter((name) => !names.includes(name));
  if (unknown.length) console.error(`No such example: ${unknown.join(', ')}. There are: ${names.join(', ') || 'none'}`);
  const chosen = positionals.length ? songs.filter((_, i) => positionals.includes(names[i])) : songs;
  let missing = positionals.length ? unknown.length : leftOut;
  for (const song of chosen) { // one after the other: the GPU does it like that anyway
    const { ok, text } = await prepare(`ws://127.0.0.1:${config.port}/ws`, song, values.again ? ANSWER.NEW : ANSWER.CURRENT);
    console.log(`${song.title}: ${text}`);
    if (!ok) missing += 1;
  }
  // The server knows what it has counted, also when it keeps nothing on a disk.
  const { usd } = await fetch(`http://127.0.0.1:${config.port}/healthz`).then((res) => res.json()).catch(() => ({}));
  if (usd) console.log(`With all visitors that is about ${inDollars(usd)}.`);
  if (missing) process.exitCode = 1;
}
