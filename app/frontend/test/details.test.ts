// details.test.ts — how a code came about, in the words of "Details"
// (src/sketch/details.ts). Every form here is one that the server really sends.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { JobResultMsg } from '../src/protocol.ts';
import { detailsOf } from '../src/sketch/details.ts';

const event = { onset: 0, duration: 1, pitch: 60, velocity: 100, channel: 'pitched' } as const;
const RESULT: JobResultMsg = {
  type: 'job.result', jobId: 'job-1', revision: 1, code: 'polished', rawCode: 'raw', codegen: 'm2s+polish',
  tempoBpm: 120, events: [event, event, event],
  llm: { model: 'claude-x', source: 'sdk' },
  meta: { voiceCount: 2, polished: true, requestedMode: 'm2s+polish' },
  transcriber: { modelVersion: 'v2mix', modelChoice: 'auto', classifier: { route: 'finetuned', predictedClass: 'acoustic_band', probs: { acoustic_band: 0.918 } } },
  timings: { cutMs: 312, transcribeMs: 12_440, generateMs: 3100 },
};
const fact = (result: Partial<JobResultMsg>, name: string) =>
  detailsOf({ ...RESULT, ...result }).facts.find(([n]) => n === name)?.[1];

test('the usual way: every step, who listened and why, who wrote', () => {
  assert.deepEqual(detailsOf(RESULT), {
    facts: [
      ['Notes', '3, in 2 voices'],
      ['Time', '0.3 s to cut, 12.4 s to listen, 3.1 s to write'],
      ['Heard by', 'the fine-tuned model (v2mix), picked by the genre test, which heard acoustic band (92 %)'],
      ['Written by', 'our own program, without AI, then the AI (claude-x) cleaned it up'],
    ],
    grid: null,
    before: 'raw',
    leftOut: null,
    notes: null,
    way: 'm2s+polish',
  });
});

test('who listened: chosen by hand, without the test, with a broken test, or not known', () => {
  const heard = (transcriber: JobResultMsg['transcriber']) => fact({ transcriber }, 'Heard by');
  assert.equal(heard({ modelChoice: 'base', modelVersion: null }), 'the base model, as you chose');
  assert.equal(heard({ modelChoice: 'finetuned', modelVersion: 'v2mix' }), 'the fine-tuned model (v2mix), as you chose');
  assert.equal(heard({ modelChoice: 'auto', modelVersion: 'v2mix' }), 'the model v2mix');
  assert.equal(heard({ modelChoice: 'auto', classifier: { route: 'finetuned', error: 'no checkpoint' } }),
    'the fine-tuned model, because the genre test did not work');
  assert.equal(heard({ modelChoice: 'auto', classifier: { route: 'base', predictedClass: 'classic' } }),
    'the base model, picked by the genre test, which heard classic');
  assert.equal(heard({ modelChoice: 'auto' }), undefined, 'the stand-in for tests says nothing of itself');
  assert.equal(heard(undefined), undefined);
});

test('who wrote it, in each of the three ways', () => {
  assert.equal(fact({ codegen: 'm2s', llm: undefined }, 'Written by'), 'our own program, without AI');
  assert.equal(fact({ codegen: 'llm', attempts: 2, rawCode: undefined }, 'Written by'), 'the AI (claude-x), from the notes, at attempt 2');
  assert.equal(fact({ code: 'raw' }, 'Written by'),
    'our own program, without AI, then the AI (claude-x) looked at it and changed nothing');
  assert.match(fact({ llm: { model: 'claude-x', source: 'cli' } }, 'Written by')!, /the AI \(claude-x, cli\)/);
  assert.equal(fact({ codegen: 'm2s', llm: undefined, meta: { codegen: 'm2s' } }, 'Written by'), 'MIDI-To-Strudel, a tool without AI',
    'a kept answer may be older than our own program');
});

test('the clean-up that was left out is said, and there is no code "before the AI" then', () => {
  const { leftOut, before, way } = detailsOf({
    ...RESULT, codegen: 'm2s', llm: undefined,
    meta: { ...RESULT.meta, requestedMode: 'm2s+polish', polished: false, polishSkipped: 'The AI could not be reached.' },
  });
  assert.deepEqual([leftOut, before], ['The AI could not be reached.', null]);
  assert.equal(way, 'm2s+polish', 'what was asked for, so "write it again" tries the same once more');
});

test('after a change in words: the times of the first version stay, the change has its own', () => {
  const changed = { change: { wish: 'darker' }, attempts: 2, timings: { transcribeMs: 5000, generateMs: 2150 } };
  assert.equal(fact(changed, 'Time'), '5.0 s to listen');
  assert.equal(fact(changed, 'Last change'), 'the AI (claude-x), 2.1 s');
  assert.equal(fact(changed, 'Written by'), 'our own program, without AI, then the AI cleaned it up');
  assert.equal(detailsOf({ ...RESULT, ...changed }).notes, null, 'nobody could say what it has done to the notes');
  const heard = { ...changed, change: { wish: 'darker', notes: 'The notes are the same.' } };
  assert.equal(detailsOf({ ...RESULT, ...heard }).notes, 'The notes are the same.');
  assert.equal(fact(heard, 'Last change'), 'the AI (claude-x), 2.1 s. The notes are the same.');
});

test('an example that is there already has no times of its own', () => {
  assert.equal(fact({ timings: {} }, 'Time'), undefined);
  assert.equal(detailsOf({ ...RESULT, describeText: 'grid' }).grid, 'grid');
});
