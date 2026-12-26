import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { noteToMidi } from '@strudel/core';
import { evalStrudel } from '../strudel_eval.mjs';

const HERE = join(fileURLToPath(import.meta.url), '..', '..');
const read = (name) => JSON.parse(readFileSync(join(HERE, name), 'utf8'));
const { kit, machines, others } = read('sounds.json');
const exists = new Set([
  ...`${kit} ${others} white pink brown`.split(' '),
  ...Object.keys(read('instruments.json').synths),
  ...Object.entries(machines).flatMap(([machine, drums]) => drums.split(' ').map((drum) => `${machine}_${drum}`)),
]);

function sketches(n, ...more) {
  const dir = mkdtempSync(join(tmpdir(), 'sketches-'));
  try {
    execFileSync(process.execPath, [join(HERE, 'generate.mjs'), '--n', String(n), '--seed', '1', '--temp', '0.2', '--out', dir, ...more], { stdio: 'pipe' });
    return readdirSync(dir).map((file) => readFileSync(join(dir, file), 'utf8'));
  } finally {
    rmSync(dir, { recursive: true });
  }
}

for (const more of [['--timbre-coverage'], []]) {
  test(`a sketch asks only for sounds that strudel.cc has, and for notes that are notes ${more}`, async () => {
    const played = new Set();
    for (const code of sketches(120, ...more)) {
      const { pattern, cps } = await evalStrudel(code);
      const events = pattern.queryArc(0, 8, { _cps: cps }).filter((hap) => hap.hasOnset());
      assert.ok(events.length, `nothing to hear in ${code}`);
      for (const { value } of events) {
        const sound = String(value.s ?? value.sound ?? 'triangle').replace(/:\d+$/, '');
        played.add(value.bank ? `${value.bank}_${sound}` : sound);
        if (typeof value.note === 'string') assert.doesNotThrow(() => noteToMidi(value.note), code);
      }
    }
    assert.deepEqual([...played].filter((name) => !exists.has(name)), []);
    const rotated = new Set([...played].filter((name) => /^[A-Z]/.test(name)).map((name) => name.split('_')[0]));
    if (more.length) assert.ok(rotated.size > 30, `${rotated.size} drum machines`);
  });
}

test('a melody of step numbers has a scale: without one a synthesizer plays the same C again and again', () => {
  const { synths, recorded } = read('instruments.json');
  const voices = sketches(300).flatMap((code) => code.split('\n').filter((line) => /\bn\(/.test(line)));
  assert.ok(voices.length > 30, `${voices.length} voices with step numbers`);
  for (const line of voices) {
    const names = line.match(/\b(?:s|sound)\("([^"]*)"\)/)?.[1].match(/[a-z]\w*/gi) ?? [];
    assert.ok(line.includes('.scale(') || !names.every((name) => name in synths || name in recorded), line);
    assert.doesNotMatch(line, /\bn\("[^"]*\b[a-g][#bs]?\d/i, 'a step number, not the name of a note');
  }
});

test('the same seed gives the same sketches', () => {
  assert.deepEqual(sketches(5, '--timbre-coverage'), sketches(5, '--timbre-coverage'));
});
