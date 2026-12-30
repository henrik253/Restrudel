// ws.ts — a small reconnecting WebSocket wrapper. Jobs live on the server, so a
// dropped connection is not fatal: we reconnect with backoff and the app
// re-subscribes to its job in the onOpen hook (on the first connection too,
// which is how a reload gets its conversion back).
//
// A locked phone is the hard case. The browser suspends the tab, the socket
// dies without an onclose that we can act on, and the page comes back looking
// connected while nothing arrives. Four things catch that:
//   * a ping every 25 s, with a pong expected — silence means the socket is dead;
//   * 'visibilitychange': the moment the phone is unlocked, check the socket;
//   * 'pageshow': the same for a page restored from the back/forward cache;
//   * 'online': a connection is back, so try again now instead of after backoff.
//
// All four are tested twice over: in Node against a fake socket
// (test/ws.test.ts) and in a real browser that is frozen and woken again
// (test/browser/, steps/locked-phone.json).
import { PROTOCOL, type ServerMsg } from '../protocol.ts';
import type { ConnectionState } from './jobstate';

export type { ConnectionState } from './jobstate';

/** Every 25 s: under the 30 s idle timeout of common proxies. */
const PING_EVERY_MS = 25_000;
/** No pong in this long and we treat the socket as dead. */
const PONG_WITHIN_MS = 10_000;
/**
 * … unless a snippet has just been sent. It is up to 700 kB, the ping waits
 * behind it, and a slow phone line needs its time. Hanging up then would lose
 * the very conversion that is on its way.
 */
const PATIENCE_MS = 60_000;
/**
 * … and unless the page itself was held up, by a slow device or a locked phone.
 * Then the pong may lie there, only nobody has read it yet. It gets this moment.
 */
const HELD_UP_MS = 1500;

export interface SocketDeps {
  pingEveryMs?: number;
  pongWithinMs?: number;
  patienceMs?: number;
  heldUpMs?: number;
  /**
   * How a socket is opened. The seam the tests use: a fake socket plus fake
   * `document`/`window` is enough to drive a locked phone in Node.
   */
  open?: (url: string) => WebSocket;
}

export class ReconnectingSocket {
  private ws: WebSocket | null = null;
  private backoffMs = 500;
  private closed = false;
  private hasConnectedOnce = false;
  private reconnectTimer: number | undefined;
  private pingTimer: number | undefined;
  private pongTimer: number | undefined;
  private readonly pingEveryMs: number;
  private readonly pongWithinMs: number;
  private readonly patienceMs: number;
  private readonly heldUpMs: number;
  /** Until then a missing pong only means that a snippet is still going up. */
  private patientUntil = 0;
  private readonly open: (url: string) => WebSocket;

  onMessage: (msg: ServerMsg) => void = () => {};
  onState: (state: ConnectionState) => void = () => {};
  /** Called on every established connection, the first one included. */
  onOpen: (isReconnect: boolean) => void = () => {};

  // Plain fields, not parameter properties: Node strips the types of this file
  // when the tests import it, and strip-only mode cannot do those.
  private readonly url: string;

  constructor(url: string, deps: SocketDeps = {}) {
    this.url = url;
    this.pingEveryMs = deps.pingEveryMs ?? PING_EVERY_MS;
    this.pongWithinMs = deps.pongWithinMs ?? PONG_WITHIN_MS;
    this.patienceMs = deps.patienceMs ?? PATIENCE_MS;
    this.heldUpMs = deps.heldUpMs ?? HELD_UP_MS;
    this.open = deps.open ?? ((url: string) => new WebSocket(url));
  }

  connect() {
    if (this.closed) return;
    if (this.ws) return; // already connecting or open
    this.onState('connecting');
    let ws: WebSocket;
    try {
      ws = this.open(this.url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    ws.binaryType = 'arraybuffer';
    this.ws = ws;

    ws.onopen = () => {
      const isReconnect = this.hasConnectedOnce;
      this.hasConnectedOnce = true;
      this.backoffMs = 500;
      this.patientUntil = 0;
      this.onState('open');
      this.startPinging();
      this.onOpen(isReconnect);
    };
    ws.onmessage = (ev) => {
      if (typeof ev.data !== 'string') return;
      let msg: ServerMsg | { type: 'pong' };
      try {
        msg = JSON.parse(ev.data) as ServerMsg;
      } catch {
        return; // ignore unparseable frames
      }
      // Any frame proves the socket is alive; the pong is ours and stops here.
      this.clearPongTimer();
      if ((msg as { type: string }).type === 'pong') return;
      this.patientUntil = 0; // the server has read what we sent
      this.onMessage(msg as ServerMsg);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return; // a socket we already gave up on
      this.ws = null;
      this.stopPinging();
      if (this.closed) return;
      this.onState('closed');
      this.scheduleReconnect();
    };
    ws.onerror = () => ws.close();

    this.listenToDevice();
  }

  /**
   * Connect now instead of waiting out the backoff — the phone is back, or the
   * network is. Does nothing while a socket is open or being opened.
   */
  revive() {
    if (this.closed || this.ws) return;
    clearTimeout(this.reconnectTimer);
    this.backoffMs = 500;
    this.connect();
  }

  /** Is the connection still answering? Asks, and reports when it does not. */
  check() {
    if (!this.isOpen) {
      this.revive();
      return;
    }
    this.ping();
  }

  get isOpen() {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  send(msg: object): boolean {
    if (!this.isOpen) return false;
    this.ws!.send(JSON.stringify(msg));
    return true;
  }

  sendBinary(buf: ArrayBuffer): boolean {
    if (!this.isOpen) return false;
    this.patientUntil = Date.now() + this.patienceMs;
    this.ws!.send(buf);
    return true;
  }

  close() {
    this.closed = true;
    clearTimeout(this.reconnectTimer);
    this.stopPinging();
    this.unlistenFromDevice();
    this.ws?.close();
    this.ws = null;
  }

  private scheduleReconnect() {
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => this.connect(), this.backoffMs);
    this.backoffMs = Math.min(this.backoffMs * 2, 8000);
  }

  private ping() {
    if (!this.send({ type: 'ping' })) return;
    if (this.pongTimer !== undefined) return; // one timeout at a time
    this.expectAnswer();
  }

  private expectAnswer(withinMs = this.pongWithinMs) {
    const due = Date.now() + withinMs;
    this.pongTimer = setTimeout(() => {
      this.pongTimer = undefined;
      if (Date.now() < this.patientUntil) {
        this.expectAnswer();
        return;
      }
      if (Date.now() - due > this.heldUpMs) {
        this.expectAnswer(this.heldUpMs);
        return;
      }
      // Dead: close it ourselves so onclose starts the reconnect.
      const ws = this.ws;
      this.ws = null;
      this.stopPinging();
      if (this.closed) return;
      try {
        ws?.close();
      } catch {
        // already gone
      }
      this.onState('closed');
      this.scheduleReconnect();
    }, withinMs);
  }

  private startPinging() {
    this.stopPinging();
    this.pingTimer = setInterval(() => this.ping(), this.pingEveryMs);
  }

  private stopPinging() {
    clearInterval(this.pingTimer);
    this.pingTimer = undefined;
    this.clearPongTimer();
  }

  private clearPongTimer() {
    clearTimeout(this.pongTimer);
    this.pongTimer = undefined;
  }

  private onVisible = () => {
    if (document.visibilityState === 'visible') this.check();
  };

  private onOnline = () => this.revive();

  private listening = false;

  private listenToDevice() {
    if (this.listening || typeof document === 'undefined' || typeof window === 'undefined') return;
    this.listening = true;
    document.addEventListener('visibilitychange', this.onVisible);
    window.addEventListener('online', this.onOnline);
    window.addEventListener('pageshow', this.onVisible);
  }

  private unlistenFromDevice() {
    if (!this.listening) return;
    this.listening = false;
    document.removeEventListener('visibilitychange', this.onVisible);
    window.removeEventListener('online', this.onOnline);
    window.removeEventListener('pageshow', this.onVisible);
  }
}

export function wsUrl(): string {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${location.host}/ws?protocol=${PROTOCOL}`;
}
