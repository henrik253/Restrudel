// origin.test.mjs — step 1: another website must not be able to use this
// backend from its visitors' browsers. A WebSocket handshake has no CORS
// preflight, so the Origin header is the only signal we get.
//
// The trap this test pins down: `npm run dev` serves the page on :5173 while
// the backend listens on :8787 (app/frontend/src/lib/upload.ts), so a plain
// "Origin must equal Host" would lock the developer out.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { describe, it } from 'node:test';

import WebSocket from 'ws';

import { isProduction, loadConfig } from '../src/config.mjs';
import { originAllowed, parseAllowedOrigins } from '../src/lib/origin.mjs';
import { createApp } from '../src/server.mjs';
import { testConfig } from './helpers.mjs';

const DEV = parseAllowedOrigins('http://localhost:5173,http://127.0.0.1:5173');

describe('who may talk to this backend', () => {
  it('lets the page we serve ourselves in', () => {
    assert.equal(originAllowed('https://restrudel.tech', 'restrudel.tech', []), true);
    assert.equal(originAllowed('https://www.restrudel.tech', 'www.restrudel.tech', []), true);
    assert.equal(originAllowed('http://127.0.0.1:8787', '127.0.0.1:8787', []), true);
    // Caddy passes the public host through, so the port stays out of both.
    assert.equal(originAllowed('HTTPS://Restrudel.Tech/', 'restrudel.tech', []), true);
  });

  it('keeps other websites out', () => {
    assert.equal(originAllowed('https://evil.example', 'restrudel.tech', []), false);
    // A near-miss name and a different port are different origins.
    assert.equal(originAllowed('https://restrudel.tech.evil.example', 'restrudel.tech', []), false);
    assert.equal(originAllowed('http://restrudel.tech:8080', 'restrudel.tech', []), false);
    // A sandboxed iframe or a file:// page sends the literal "null".
    assert.equal(originAllowed('null', 'restrudel.tech', []), false);
    assert.equal(originAllowed('not a url', 'restrudel.tech', []), false);
  });

  it('lets the Vite dev server in, because it runs on another port', () => {
    assert.equal(originAllowed('http://localhost:5173', '127.0.0.1:8787', DEV), true);
    assert.equal(originAllowed('http://127.0.0.1:5173', '127.0.0.1:8787', DEV), true);
    // ALLOWED_ORIGINS= (empty) drops them again, for the server.
    assert.equal(originAllowed('http://localhost:5173', '127.0.0.1:8787', []), false);
    assert.deepEqual(parseAllowedOrigins(''), []);
    assert.deepEqual(parseAllowedOrigins(' http://A.test/ , '), ['http://a.test']);
  });

  it('lets programs without an Origin in (curl, the health check, these tests)', () => {
    assert.equal(originAllowed(undefined, 'restrudel.tech', []), true);
    assert.equal(originAllowed('', 'restrudel.tech', []), true);
  });
});

describe('a real server does not allow the development addresses by default', () => {
  it('adds them while developing and drops them in production', () => {
    // The whole point: nobody has to remember a setting on the server. The
    // systemd unit sets NODE_ENV=production, PRODUCTION=1 covers a server
    // started some other way.
    assert.deepEqual(loadConfig({}).allowedOrigins, DEV);
    assert.deepEqual(loadConfig({ NODE_ENV: 'development' }).allowedOrigins, DEV);
    assert.deepEqual(loadConfig({ NODE_ENV: 'production' }).allowedOrigins, []);
    assert.deepEqual(loadConfig({ PRODUCTION: '1' }).allowedOrigins, []);
    assert.equal(isProduction({ NODE_ENV: 'production' }), true);
    assert.equal(isProduction({}), false);
  });

  it('lets ALLOWED_ORIGINS override in both directions', () => {
    assert.deepEqual(
      loadConfig({ NODE_ENV: 'production', ALLOWED_ORIGINS: 'https://staging.test' }).allowedOrigins,
      ['https://staging.test'],
    );
    assert.deepEqual(loadConfig({ ALLOWED_ORIGINS: '' }).allowedOrigins, []);
  });

  it('refuses the dev server when the config says production', async () => {
    const { app, port } = await startApp({
      allowedOrigins: loadConfig({ NODE_ENV: 'production' }).allowedOrigins,
    });
    try {
      assert.equal(await handshake(port, 'http://localhost:5173'), 'http 403');
      assert.equal(await handshake(port, `http://127.0.0.1:${port}`), 'open', 'our own page');
    } finally {
      app.close();
    }
  });
});

async function startApp(overrides = {}) {
  const app = createApp(testConfig({ transcriber: 'mock', llm: { provider: 'fake' }, ...overrides }));
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  return { app, port: app.server.address().port };
}

/** Open a socket and report what happened: 'open' or the HTTP status. */
async function handshake(port, origin) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, origin ? { origin } : {});
  try {
    const result = await Promise.race([
      once(ws, 'open').then(() => 'open'),
      once(ws, 'unexpected-response').then(([, res]) => `http ${res.statusCode}`),
      once(ws, 'error').then(([e]) => `error ${e.message}`),
    ]);
    return result;
  } finally {
    ws.close();
  }
}

describe('the /ws handshake checks the origin', () => {
  it('accepts our own page, the dev server and programs; refuses a foreign page', async () => {
    const { app, port } = await startApp();
    try {
      assert.equal(await handshake(port, `http://127.0.0.1:${port}`), 'open', 'our own page');
      assert.equal(await handshake(port, 'http://localhost:5173'), 'open', 'npm run dev');
      assert.equal(await handshake(port, undefined), 'open', 'a program without an Origin');
      assert.equal(await handshake(port, 'https://evil.example'), 'http 403', 'another website');
    } finally {
      app.close();
    }
  });

  it('refuses the dev server too when ALLOWED_ORIGINS is empty', async () => {
    const { app, port } = await startApp({ allowedOrigins: [] });
    try {
      assert.equal(await handshake(port, 'http://localhost:5173'), 'http 403');
      assert.equal(await handshake(port, `http://127.0.0.1:${port}`), 'open');
    } finally {
      app.close();
    }
  });

  it('still answers 404 on an unknown socket path', async () => {
    const { app, port } = await startApp();
    try {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/nope`);
      ws.on('error', () => {}); // a refused handshake also emits 'error'
      const [, res] = await once(ws, 'unexpected-response');
      assert.equal(res.statusCode, 404);
      res.resume();
      ws.terminate();
    } finally {
      app.close();
    }
  });
});

describe('the upload endpoint checks the origin', () => {
  it('refuses a foreign page and grants nothing it could read', async () => {
    const { app, port } = await startApp();
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/upload`, {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream', origin: 'https://evil.example' },
        body: 'x',
      });
      assert.equal(res.status, 403);
      assert.equal((await res.json()).code, 'forbidden_origin');
      assert.equal(res.headers.get('access-control-allow-origin'), null);
    } finally {
      app.close();
    }
  });

  it('answers the dev server with its own origin, never with *', async () => {
    const { app, port } = await startApp();
    try {
      const res = await fetch(`http://127.0.0.1:${port}/healthz`, {
        headers: { origin: 'http://localhost:5173' },
      });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('access-control-allow-origin'), 'http://localhost:5173');
      assert.equal(res.headers.get('vary'), 'origin');

      const preflight = await fetch(`http://127.0.0.1:${port}/api/upload`, {
        method: 'OPTIONS',
        headers: { origin: 'http://localhost:5173' },
      });
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers.get('access-control-allow-origin'), 'http://localhost:5173');
    } finally {
      app.close();
    }
  });
});
