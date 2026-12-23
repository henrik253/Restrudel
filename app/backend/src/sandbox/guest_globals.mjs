// guest_globals.mjs — functions the Strudel engine expects and the sandbox does
// not have. Imported first by guest.mjs, so they exist before the engine loads.
const nothing = () => {};

globalThis.console = { log: nothing, info: nothing, warn: nothing, error: nothing, debug: nothing };
globalThis.performance = { now: () => Date.now() };
// We only ask a pattern for its events and never wait for a timer.
globalThis.setTimeout = globalThis.setInterval = () => 0;
globalThis.clearTimeout = globalThis.clearInterval = nothing;
