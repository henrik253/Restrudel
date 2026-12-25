// measure.mjs — how long did a step take, and how did it end?

/**
 * Wrap `write` into a stopwatch: `measure('cut', work)` runs the work, passes on
 * what it returns or throws, and writes one row either way. The work gets the
 * row and can put numbers of its own into it (tokens, GPU time, cost).
 *
 * An error is written as its code. Its message stays out: it can quote what the
 * visitor typed.
 *
 * @param {(row: {step: string, startedAt: number, ms: number, error?: string}) => void} write
 * @returns {<T>(step: string, work: (row: object) => Promise<T>) => Promise<T>}
 */
export const measurer = (write) => async (step, work) => {
  const row = { step, startedAt: Date.now() };
  try {
    return await work(row);
  } catch (e) {
    row.error = e?.code ?? (e?.status ? `http_${e.status}` : 'internal');
    throw e;
  } finally {
    write({ ...row, ms: Date.now() - row.startedAt });
  }
};

/** For a caller who wants no numbers. */
export const unmeasured = measurer(() => {});
