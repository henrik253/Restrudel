// fake_idb.ts — as much of IndexedDB as lib/keep.ts uses, for Node: one store,
// get/put/delete, and the property the several-tabs rules are built on: one
// transaction that writes runs alone, the next one waits until it is through.
// `put` keeps a copy, as the real one does: changing the object afterwards must
// not change what is kept.

type Handler = (() => void) | null;

class FakeRequest {
  result: unknown = undefined;
  onsuccess: Handler = null;
  onerror: Handler = null;
  onupgradeneeded: Handler = null;
  onblocked: Handler = null;
}

class FakeTransaction {
  oncomplete: Handler = null;
  onabort: Handler = null;
  private steps: (() => void)[] = [];
  private readonly data: Map<string, unknown>;
  private readonly done: () => void;

  constructor(data: Map<string, unknown>, done: () => void) {
    this.data = data;
    this.done = done;
  }

  objectStore() {
    const ask = (work: () => unknown) => {
      const req = new FakeRequest();
      this.steps.push(() => {
        req.result = work();
        req.onsuccess?.();
      });
      return req;
    };
    return {
      get: (key: string) => ask(() => this.data.get(key)),
      put: (value: object, key: string) => {
        const copy = { ...value };
        return ask(() => void this.data.set(key, copy));
      },
      delete: (key: string) => ask(() => void this.data.delete(key)),
    };
  }

  /** One request per turn; a request made in an answer still belongs to us. */
  run() {
    const step = this.steps.shift();
    if (step) {
      step();
      setImmediate(() => this.run());
      return;
    }
    this.oncomplete?.();
    this.done();
  }
}

/** Puts a fresh, empty IndexedDB on globalThis; all "tabs" of a test share it. */
export function fakeIndexedDb() {
  const data = new Map<string, unknown>();
  const stores = new Set<string>();
  const queue: FakeTransaction[] = [];
  let running = false;

  const next = () => {
    const tx = queue.shift();
    running = tx !== undefined;
    if (tx) setImmediate(() => tx.run());
  };
  const db = {
    objectStoreNames: { contains: (name: string) => stores.has(name) },
    createObjectStore: (name: string) => void stores.add(name),
    transaction: () => {
      const tx = new FakeTransaction(data, next);
      queue.push(tx);
      if (!running) next();
      return tx;
    },
    close: () => {},
  };
  (globalThis as Record<string, unknown>).indexedDB = {
    open: () => {
      const req = new FakeRequest();
      req.result = db;
      setImmediate(() => {
        if (stores.size === 0) req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };
  return { data };
}

export function noIndexedDb() {
  delete (globalThis as Record<string, unknown>).indexedDB;
}
