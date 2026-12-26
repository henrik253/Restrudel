// guest.mjs — our side INSIDE the sandbox. bundle.mjs packs it into one script
// together with the Strudel engine; worker.mjs calls evaluate().
//
// The generated code runs right next to this function and can change it, so
// worker.mjs checks every answer again on the outside.
import './guest_globals.mjs';
import { evalStrudel } from 'strudel_eval'; // = DATA_GEN_DIR/strudel_eval.mjs

globalThis.evaluate = async (code, cycles) => {
  try {
    const { pattern, cps } = await evalStrudel(code);
    const onsets = pattern.queryArc(0, cycles, { _cps: cps }).filter((hap) => hap.hasOnset());
    return JSON.stringify({ ok: true, events: onsets.length });
  } catch (e) {
    return JSON.stringify({ ok: false, error: String(e?.message ?? e) });
  }
};
