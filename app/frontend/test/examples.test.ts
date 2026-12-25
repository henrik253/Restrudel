// examples.test.ts — the songs a visitor can try without a file. Whether the
// recordings are there and as long as the list says is tested by the backend
// (its test/examples.test.mjs): it reads the same list.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { EXAMPLE_SONGS, exampleOf, fetchExample, markedIn, uploadIdOf } from '../src/examples.ts';

const real = globalThis.fetch;
afterEach(() => { globalThis.fetch = real; });

test('every example is found by the id the server knows it by, and nothing else is one', () => {
  assert.ok(EXAMPLE_SONGS.length > 0);
  for (const song of EXAMPLE_SONGS) {
    assert.equal(exampleOf(uploadIdOf(song)), song);
    assert.deepEqual(markedIn(uploadIdOf(song)), { start: song.part[0], end: song.part[1] });
  }
  assert.equal(new Set(EXAMPLE_SONGS.map(uploadIdOf)).size, EXAMPLE_SONGS.length);
  for (const id of [null, undefined, '', 'fur-elise', 'example:', '8c0a6b0e-0000-4000-8000-000000000000']) {
    assert.equal(exampleOf(id), undefined);
    assert.equal(markedIn(id), null);
  }
});

test('a recording comes as a file with the name of the song', async () => {
  const asked: string[] = [];
  globalThis.fetch = (async (url: string) => {
    asked.push(url);
    return new Response('la la', { headers: { 'content-type': 'audio/mpeg' } });
  }) as typeof fetch;
  const file = await fetchExample(EXAMPLE_SONGS[0]);
  assert.deepEqual([file.name, file.type, await file.text()], ['Für Elise.mp3', 'audio/mpeg', 'la la']);
  assert.deepEqual(asked, ['/examples/fur-elise-piano.mp3']);
});

test('a server without the recording answers with the page itself: that is no song', async () => {
  globalThis.fetch = (async () => new Response('<html>', { headers: { 'content-type': 'text/html' } })) as typeof fetch;
  await assert.rejects(fetchExample(EXAMPLE_SONGS[0]), /text\/html/);
  globalThis.fetch = (async () => new Response('', { status: 404, headers: { 'content-type': 'audio/mpeg' } })) as typeof fetch;
  await assert.rejects(fetchExample(EXAMPLE_SONGS[0]), /404/);
});
