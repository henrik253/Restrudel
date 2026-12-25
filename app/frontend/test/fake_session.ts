// fake_session.ts — sessionStorage for Node. One call is one tab: it starts
// empty, and what a "reload" finds is what was written since.

export function fakeSession() {
  const map = new Map<string, string>();
  const store = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
  };
  (globalThis as Record<string, unknown>).sessionStorage = store;
  return { store, map };
}

export function noSession() {
  delete (globalThis as Record<string, unknown>).sessionStorage;
}
