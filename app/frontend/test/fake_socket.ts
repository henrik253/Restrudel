// fake_socket.ts — a WebSocket for the tests: it opens when the test says so,
// keeps what was sent, and says what the test wants the server to say.

export class FakeSocket {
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
