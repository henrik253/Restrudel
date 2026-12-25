// ws.test.ts — the socket wrapper that makes a reload and a locked phone
// survivable: it must re-subscribe on the FIRST connection, notice a socket
// that is dead without saying so, and come back the moment the page is shown
// again instead of waiting out its backoff.
//
// No browser: a fake socket through the `open` seam, plus a fake document and
// window for the three device events. The timings are shrunk (ping 20 ms, pong
// 30 ms) so the real clock can be used — the production values are 25 s/10 s.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { ReconnectingSocket, wsUrl } from '../src/lib/ws.ts';

const FAST = { pingEveryMs: 20, pongWithinMs: 30 };
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

class FakeSocket {
  readyState = 0; // CONNECTING
  /** Answer every ping, the way a live server does. */
  autoPong = false;
  binaryType = '';
  sent: unknown[] = [];
  closedByUs = false;
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: unknown) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;

  url: string;

  constructor(url: string) {
    this.url = url;
  }

  send(data: unknown) {
    this.sent.push(data);
    // After the caller has armed its pong timer, never before it.
    if (this.autoPong && data === JSON.stringify({ type: 'ping' })) {
      queueMicrotask(() => this.deliver({ type: 'pong' }));
    }
  }

  close() {
    this.closedByUs = true;
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.({});
  }

  /** The connection is established. */
  accept() { this.readyState = 1; this.onopen?.({}); }

  /** A frame from the server. */
  deliver(obj: unknown) { this.onmessage?.({ data: JSON.stringify(obj) }); }

  /** The server hung up and the browser told us. */
  drop() { this.readyState = 3; this.onclose?.({}); }

  get pings() { return this.sent.filter((s) => s === JSON.stringify({ type: 'ping' })).length; }
}

/** A fresh fake device for each test; returns the handler firing helpers. */
function device() {
  const handlers = new Map<string, Set<() => void>>();
  const add = (type: string, fn: () => void) => {
    if (!handlers.has(type)) handlers.set(type, new Set());
    handlers.get(type)!.add(fn);
  };
  const remove = (type: string, fn: () => void) => handlers.get(type)?.delete(fn);
  const doc = { visibilityState: 'visible', addEventListener: add, removeEventListener: remove };
  (globalThis as Record<string, unknown>).document = doc;
  (globalThis as Record<string, unknown>).window = { addEventListener: add, removeEventListener: remove };
  return {
    doc,
    fire: (type: string) => [...(handlers.get(type) ?? [])].forEach((fn) => fn()),
    count: (type: string) => handlers.get(type)?.size ?? 0,
  };
}

// A test that fails never reaches its own close(). Its timers would go on, and
// the whole run would hang instead of reporting the failure.
const wrappers: ReconnectingSocket[] = [];
afterEach(() => wrappers.splice(0).forEach((socket) => socket.close()));

/** A wrapper on a fake socket; `made` is every socket it has opened. */
function connected(opts: { autoPong?: boolean; patienceMs?: number } = {}) {
  const made: FakeSocket[] = [];
  const socket = new ReconnectingSocket('ws://test/ws', {
    ...FAST,
    patienceMs: opts.patienceMs,
    open: ((u: string) => {
      const s = new FakeSocket(u);
      s.autoPong = !!opts.autoPong;
      made.push(s);
      return s;
    }) as unknown as (url: string) => WebSocket,
  });
  wrappers.push(socket);
  const opens: boolean[] = [];
  const states: string[] = [];
  const messages: unknown[] = [];
  socket.onOpen = (isReconnect) => opens.push(isReconnect);
  socket.onState = (s) => states.push(s);
  socket.onMessage = (m) => messages.push(m);
  socket.connect();
  return { socket, opens, states, messages, made, first: made[0] };
}

test('the first connection also gets the onOpen hook (that is how a reload re-subscribes)', () => {
  const dev = device();
  const { socket, opens, states, made, first } = connected();
  assert.equal(made.length, 1);
  assert.deepEqual(states, ['connecting']);
  first.accept();
  assert.deepEqual(opens, [false], 'isReconnect is false, but the hook still runs');
  assert.deepEqual(states, ['connecting', 'open']);
  assert.equal(socket.isOpen, true);
  socket.close();
  assert.equal(dev.count('visibilitychange'), 0, 'close() takes the listeners off again');
});

test('a dropped connection comes back as a reconnect', async () => {
  device();
  const { socket, opens, states, made, first } = connected();
  first.accept();
  first.drop();
  assert.equal(states.at(-1), 'closed');
  await pause(700); // backoff starts at 500 ms
  assert.equal(made.length, 2, 'it tried again by itself');
  made[1].accept();
  assert.deepEqual(opens, [false, true], 'the second hook says "reconnect", so the app re-subscribes');
  socket.close();
});

test('a socket that stops answering is given up on and replaced', async () => {
  device();
  const { socket, states, made, first } = connected();
  first.accept();
  await pause(35);
  assert.ok(first.pings >= 1, 'it pings while it is open');
  await pause(45); // no pong within 30 ms
  assert.equal(states.at(-1), 'closed', 'silence counts as dead');
  assert.equal(first.closedByUs, true);
  await pause(700);
  assert.equal(made.length, 2, 'and a new socket is opened');
  socket.close();
});

// A snippet is up to 700 kB, and a ping waits in the line behind it. On a slow
// phone connection that takes longer than any pong may.
test('a snippet that is still going up does not count as silence', async () => {
  device();
  const { socket, states, made, first } = connected({ patienceMs: 150 });
  first.accept();
  assert.equal(socket.sendBinary(new ArrayBuffer(8)), true);
  await pause(110); // three times as long as a pong may take
  assert.equal(states.at(-1), 'open', 'hanging up now would lose the conversion that is on its way');
  assert.equal(made.length, 1);
  await pause(150);
  assert.equal(states.at(-1), 'closed', 'but not for ever');
  socket.close();
});

test('once the server has answered the snippet, silence counts again', async () => {
  device();
  const { socket, states, first } = connected({ patienceMs: 5000 });
  first.accept();
  socket.sendBinary(new ArrayBuffer(8));
  first.deliver({ type: 'job.accepted', jobId: 'job-1', revision: 1, status: 'queued' });
  await pause(110);
  assert.equal(states.at(-1), 'closed');
  socket.close();
});

test('a pong keeps the socket, and is not handed to the app', async () => {
  device();
  const { socket, states, messages, made, first } = connected({ autoPong: true });
  first.accept();
  await pause(90); // four ping rounds, each answered
  assert.ok(first.pings >= 3, 'it keeps asking');
  assert.deepEqual(states, ['connecting', 'open'], 'still open');
  assert.equal(made.length, 1, 'and no replacement socket');
  assert.deepEqual(messages, [], 'the pongs stop in the wrapper');
  first.deliver({ type: 'hello', limits: {} });
  assert.equal((messages[0] as { type: string }).type, 'hello');
  socket.close();
});

test('a locked phone: hidden, dead socket, then shown again — the job is claimed back', async () => {
  const dev = device();
  const { socket, opens, states, made, first } = connected();
  first.accept();
  assert.deepEqual(opens, [false]);

  // The phone is locked: the tab is frozen, so nothing in here runs. The
  // server, meanwhile, gives up on the socket without the browser noticing.
  dev.doc.visibilityState = 'hidden';
  dev.fire('visibilitychange');
  const pingsWhileAwake = first.pings;

  // Unlocked. The page looks connected, so the wrapper has to ask.
  dev.doc.visibilityState = 'visible';
  dev.fire('visibilitychange');
  assert.equal(first.pings, pingsWhileAwake + 1, 'it asks the socket whether it is still there');

  await pause(45); // no pong: that socket was dead after all
  assert.equal(states.at(-1), 'closed');
  await pause(700);
  assert.equal(made.length, 2, 'a new socket');
  made[1].accept();
  assert.deepEqual(opens, [false, true], 'and the app re-subscribes to its job');
  socket.close();
});

test('a page shown again with no socket at all reconnects at once, not after the backoff', () => {
  const dev = device();
  const { socket, made, first } = connected();
  first.accept();
  first.drop(); // now there is no socket and a 500 ms timer is running
  assert.equal(made.length, 1);
  dev.fire('pageshow'); // bfcache restore, or the phone unlocked
  assert.equal(made.length, 2, 'no waiting: the visitor is looking at the page now');
  socket.close();
});

test('the network coming back also reconnects at once', () => {
  const dev = device();
  const { socket, made, first } = connected();
  first.accept();
  first.drop();
  dev.fire('online');
  assert.equal(made.length, 2);
  socket.close();
});

test('close() is final: no pings, no reconnect, no listeners', async () => {
  const dev = device();
  const { socket, made, first } = connected();
  first.accept();
  socket.close();
  const pings = first.pings;
  dev.fire('pageshow');
  dev.fire('online');
  await pause(60);
  assert.equal(made.length, 1, 'a closed socket never comes back');
  assert.equal(first.pings, pings, 'and stops pinging');
  assert.equal(dev.count('online'), 0);
  assert.equal(socket.send({ type: 'job.subscribe' }), false, 'and refuses to send');
});

test('the socket URL follows the page', () => {
  (globalThis as Record<string, unknown>).location = { protocol: 'https:', host: 'restrudel.example' };
  assert.equal(wsUrl(), 'wss://restrudel.example/ws');
  (globalThis as Record<string, unknown>).location = { protocol: 'http:', host: 'localhost:5173' };
  assert.equal(wsUrl(), 'ws://localhost:5173/ws');
});
