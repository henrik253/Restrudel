// stop.mjs — was this work broken off by the visitor or by the server?

/**
 * The reason in a job's AbortSignal when the server stops. The job is on the
 * disk and goes on after the start, so whatever works on it elsewhere (the GPU)
 * is left alone. With any other reason nobody wants the result any more.
 */
export const SERVER_STOPS = Object.assign(new Error('the server stops'), { code: 'server_stops' });
