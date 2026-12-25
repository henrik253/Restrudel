// origin.mjs — which page may talk to this backend.
//
// Why: a WebSocket handshake is not stopped by the same-origin policy and
// carries no CORS preflight. Without this check any other website could open
// `wss://<us>/ws` from its own visitors' browsers and spend our GPU budget with
// their addresses. The browser does tell us who asked: the `Origin` header.
//
// The rule is "same site talks to itself": the host in `Origin` must equal the
// `Host` the request was addressed to (Caddy passes the public host through, so
// production needs no configuration at all). `npm run dev` is the exception —
// Vite serves the page on :5173 while the backend listens on :8787 — so a short
// allow list covers the development addresses (config.allowedOrigins).

/**
 * May a page from `origin` use a connection addressed to `host`?
 *
 * @param {string|undefined} origin  the request's Origin header
 * @param {string|undefined} host    the request's Host header
 * @param {string[]} allowed         extra origins, lowercase, no trailing slash
 * @returns {boolean}
 *
 * A missing Origin is allowed: browsers always send one for WebSocket
 * handshakes and for cross-site requests, so "no Origin" means a program
 * (curl, the deploy health check, our own tests), which cannot be tricked into
 * acting for somebody else. The literal string "null" — a sandboxed iframe or a
 * file:// page — is NOT the same thing and is refused.
 */
export function originAllowed(origin, host, allowed = []) {
  if (origin === undefined || origin === null || origin === '') return true;
  const normalized = String(origin).trim().toLowerCase().replace(/\/$/, '');
  if (normalized === 'null') return false;
  if (allowed.includes(normalized)) return true;
  if (!host) return false;
  let url;
  try {
    url = new URL(normalized);
  } catch {
    return false; // not a URL at all
  }
  // url.host keeps the port and drops the default one, exactly like the Host
  // header a browser sends, so this compares like with like.
  return url.host === String(host).trim().toLowerCase();
}

/** Parse ALLOWED_ORIGINS="a, b" into the list `originAllowed` expects. */
export function parseAllowedOrigins(value) {
  return String(value ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase().replace(/\/$/, ''))
    .filter(Boolean);
}
