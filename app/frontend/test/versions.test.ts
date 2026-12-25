// versions.test.ts — the code on the sheet and the way back (lib/versions.ts).
// The promise: what somebody has typed is never lost by a change in words, and
// Undo always says what it is going to take back.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  add, begin, codeOf, isHistory, onlyShown, redo, redoes, type, TYPED, undo, undoes, type History,
} from '../src/lib/versions.ts';

/** What the visitor sees: the code, and what is written on the two buttons. */
const seen = (h: History) => [codeOf(h), undoes(h), redoes(h)];

test('the first code has nothing before it and nothing after it', () => {
  const h = begin('note("c")');
  assert.deepEqual(seen(h), ['note("c")', null, null]);
  assert.equal(undo(h), h, 'the same object: nothing has happened');
  assert.equal(redo(h), h);
});

test('a wish makes a version with its own name, and Undo and Redo go between the two', () => {
  const h = add(begin('one'), 'darker bass', 'two');
  assert.deepEqual(seen(h), ['two', 'darker bass', null]);
  assert.deepEqual(seen(undo(h)), ['one', null, 'darker bass']);
  assert.deepEqual(seen(redo(undo(h))), ['two', 'darker bass', null]);
});

test('what was typed is a step of its own, and a change in words keeps it', () => {
  let h = type(begin('one'), 'one, typed');
  assert.deepEqual(seen(h), ['one, typed', TYPED, null]);
  h = add(h, 'softer drums', 'two');
  const way = [seen(h)];
  for (const step of [undo, undo, redo, redo]) way.push(seen((h = step(h))));
  assert.deepEqual(way, [
    ['two', 'softer drums', null],
    ['one, typed', TYPED, 'softer drums'],
    ['one', null, TYPED],
    ['one, typed', TYPED, 'softer drums'],
    ['two', 'softer drums', null],
  ]);
});

test('every version keeps what was typed into it, on the way back and on the way forth', () => {
  let h = type(begin('one'), 'one, typed');
  h = type(add(h, 'darker', 'two'), 'two, typed');
  assert.deepEqual(seen(h), ['two, typed', TYPED, null]);
  h = undo(h);
  assert.deepEqual(seen(h), ['two', 'darker', TYPED]);
  h = undo(h);
  assert.deepEqual(seen(h), ['one, typed', TYPED, 'darker']);
  h = redo(h);
  assert.deepEqual(seen(h), ['two', 'darker', TYPED], 'first the version as it came');
  assert.deepEqual(seen(redo(h)), ['two, typed', TYPED, null], 'then what was typed into it');
});

test('typing into an older version does not take the newer one away', () => {
  const h = type(undo(add(begin('one'), 'darker', 'two')), 'one, typed');
  assert.deepEqual(seen(h), ['one, typed', TYPED, 'darker']);
  assert.equal(codeOf(redo(h)), 'two');
});

test('a wish from an older version starts a new way from there', () => {
  let h = add(add(begin('one'), 'darker', 'two'), 'faster', 'three');
  h = add(undo(undo(h)), 'softer', 'four');
  assert.deepEqual(seen(h), ['four', 'softer', null]);
  assert.deepEqual(seen(undo(h)), ['one', null, 'softer']);
});

test('a wish after Undo of what was typed: Undo leads to the text the wish was about', () => {
  const h = add(undo(type(begin('one'), 'one, typed')), 'darker', 'two');
  assert.deepEqual(seen(undo(h)), ['one', null, 'darker']);
});

test('typed away again is not typed: no Undo for nothing', () => {
  const h = type(type(begin('one'), 'onex'), 'one');
  assert.deepEqual(seen(h), ['one', null, null]);
});

test('Ctrl+Z in the editor over the border between two versions is the same as the buttons', () => {
  const before = type(begin('one'), 'one, typed');
  const after = add(before, 'darker', 'two');
  assert.deepEqual(type(after, 'one, typed'), undo(after), 'Ctrl+Z right after the answer');
  assert.deepEqual(type(undo(after), 'two'), after, 'and Ctrl+Y');
  // The button has taken the typed words away; Ctrl+Z in the editor brings them back.
  const bare = undo(before);
  assert.deepEqual(type(bare, 'one, typed'), before);
  // Typed into the new version: Ctrl+Z goes back letter by letter first.
  const typed = type(after, 'two!');
  assert.deepEqual(type(typed, 'two'), after);
});

test('an answer that is the same text is no version', () => {
  const h = type(begin('one'), 'one, typed');
  assert.equal(add(h, 'darker', 'one, typed'), h);
  assert.equal(type(h, 'one, typed'), h);
  // As it came from the server, but the visitor has typed since: that is a difference.
  assert.deepEqual(seen(add(h, 'written again', 'one')), ['one', 'written again', null]);
});

test('without room for everything the sheet still keeps what lies on it', () => {
  const h = type(add(begin('one'), 'darker', 'two'), 'two, typed');
  assert.deepEqual(seen(onlyShown(h)), ['two, typed', TYPED, null]);
  assert.deepEqual(seen(undo(onlyShown(h))), ['two', null, TYPED]);
  assert.deepEqual(seen(onlyShown(undo(h))), ['two', null, TYPED]);
});

test('only a real history is taken from the device', () => {
  const good = type(add(begin('one'), 'darker', 'two'), 'x');
  assert.equal(isHistory(JSON.parse(JSON.stringify(good))), true);
  assert.equal(isHistory(undo(good)), true);
  const version = { name: '', code: 'one', typed: null };
  for (const bad of [
    null, undefined, 7, 'one', {}, [],
    { versions: [], at: 0, bare: false },
    { versions: [version], at: 1, bare: false },
    { versions: [version], at: -1, bare: false },
    { versions: [version], at: 0.5, bare: false },
    { versions: [version], at: 0 },
    { versions: [version], at: 0, bare: true },
    { versions: [{ ...version, code: 5 }], at: 0, bare: false },
    { versions: [{ name: '', code: 'one' }], at: 0, bare: false },
    { versions: [version, null], at: 0, bare: false },
  ]) assert.equal(isHistory(bad), false, JSON.stringify(bad));
});
