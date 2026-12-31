// report.mjs — a run (run.mjs) in words, and two runs next to each other, song by song.
//
// Nothing here says whether the music is good. When there is a grade for a song, it becomes a number of its row (rowOf
// in run.mjs) and one more line in NUMBERS: then the report shows it, and the comparison counts for how many songs it
// is higher.
import { isDeepStrictEqual } from 'node:util';

import { CODEGEN } from './protocol.mjs';
import { table } from './lib/table.mjs';

/** What is said of a song in numbers: name, where it stands in the row, digits after the point. */
const NUMBERS = [
  ['tempo', (row) => row.tempo, 2],
  ['notes heard', (row) => row.heard, 0], // by the model
  ['notes written', (row) => row.written, 0], // so many the code plays
  ['letters', (row) => row.letters, 0],
  ['s listening', (row) => row.listening, 1],
  ['s writing', (row) => row.writing, 1],
  ['dollars', (row) => row.usd, 4],
];

const NONE = '–';
const isNumber = (x) => Number.isFinite(x);
const shown = (value, digits) => (isNumber(value) ? String(Number(value.toFixed(digits))) : NONE);
export const songs = (n) => `${n} ${n === 1 ? 'song' : 'songs'}`;
const dollars = (usd) => `$${isNumber(usd) ? Number(usd.toFixed(4)) : '?'}`;
/** How it ended: with an error, or as the comparison of the notes says of the AI's code. */
const ending = ({ error, codegen, cleanUp }) =>
  error ? `failed: ${error}` : (cleanUp ?? (codegen === CODEGEN.M2S ? 'none' : codegen));
const counted = (words) =>
  [...new Set(words)]
    .sort()
    .map((word) => `${words.filter((w) => w === word).length} ${word}`)
    .join(', ');

/** "runpod (v2mix, auto), m2s+polish with claude-haiku-5-5" */
export function settingsInWords({ listening, writing, notesOf }) {
  const about = [listening.modelVersion, listening.model].filter(Boolean).join(', ');
  const ears = `${notesOf ? `the notes of ${notesOf}, from ` : ''}${listening.transcriber}${about ? ` (${about})` : ''}`;
  return `${ears}; ${writing.codegen}${writing.ai ? ` with ${writing.ai}, effort ${writing.effort}` : ''}`;
}

const lockedInWords = ({ locked, leftOut }) =>
  [
    ...(locked ? ['These are the LOCKED songs.'] : []),
    ...(leftOut
      ? [`Left out: ${songs(leftOut)} that ${leftOut === 1 ? 'is' : 'are'} ${locked ? 'not ' : ''}locked.`]
      : []),
  ].join(' ');

/** @param {{name: string, run: object, rows: object[]}} what as readRun() in run.mjs gives it */
export function report({ name, run, rows }) {
  const failed = rows.filter((row) => row.error);
  const waiting = run.songs.length - rows.length;
  return [
    [
      `${name}: ${songs(run.songs.length)}, begun ${run.begunAt.slice(0, 16).replace('T', ' ')} UTC, version ${run.version}`,
      settingsInWords(run),
      lockedInWords(run),
      `${rows.length - failed.length} converted, ${failed.length} failed${failed.length ? ` (${counted(failed.map((row) => row.error))})` : ''}` +
        `${waiting ? `, ${waiting} had no turn yet` : ''}. Cost: about ${dollars(run.spentUsd)}, the limit is ${dollars(run.limitUsd)}.`,
    ]
      .filter(Boolean)
      .join('\n'),
    ...(rows.length
      ? [
          table([
            ['song', ...NUMBERS.map(([head]) => head), 'clean-up'],
            ...rows.map((row) => [row.id, ...NUMBERS.map(([, of, digits]) => shown(of(row), digits)), ending(row)]),
          ]),
        ]
      : []),
  ].join('\n\n');
}

/** Where are the two different? "writing.codegen: m2s+polish → m2s" */
export function differences(before, now) {
  const flat = (value, name) =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? Object.entries(value).flatMap(([key, inner]) => flat(inner, name ? `${name}.${key}` : key))
      : [[name, value]];
  const [a, b] = [before, now].map((value) => new Map(flat(value, '')));
  return [...new Set([...a.keys(), ...b.keys()])]
    .filter((name) => !isDeepStrictEqual(a.get(name), b.get(name)))
    .map((name) =>
      name === 'songs'
        ? 'the songs, or what is asked of them'
        : `${name}: ${a.get(name) ?? 'none'} → ${b.get(name) ?? 'none'}`,
    );
}

/** The same part of the same recording. What was typed for it may be another thing. */
const isSamePart = (a, b) => a.audio === b.audio && a.start === b.start && a.length === b.length;
const typed = ({ tempo, prompt }) => [tempo, prompt];

/**
 * Two runs, song by song: only the songs that both have, and what has changed.
 * @param {object} a @param {object} b as readRun() in run.mjs gives them
 */
export function compare(a, b) {
  const [songsA, songsB] = [a, b].map(({ run }) => new Map(run.songs.map((song) => [song.id, song])));
  const [rowsA, rowsB] = [a, b].map(({ rows }) => new Map(rows.map((row) => [row.id, row])));
  const all = [...new Set([...songsA.keys(), ...songsB.keys()])];
  const why = (id) => {
    if (!songsB.has(id)) return `only in ${a.name}`;
    if (!songsA.has(id)) return `only in ${b.name}`;
    if (!isSamePart(songsA.get(id), songsB.get(id))) return 'another recording or part';
    return rowsA.has(id) && rowsB.has(id) ? null : 'no turn yet';
  };
  const left = all.filter(why);
  const both = all.filter((id) => !why(id)).map((id) => ({ id, a: rowsA.get(id), b: rowsB.get(id) }));
  const ids = (list) => list.map(({ id }) => id).join(', ');

  const { version, listening, writing } = a.run;
  const other = differences(
    { version, listening, writing },
    { version: b.run.version, listening: b.run.listening, writing: b.run.writing },
  );
  const worked = both.filter((pair) => !pair.a.error && !pair.b.error);
  const code = ({ id }) => (a.code(id) === b.code(id) ? 'same' : 'other');
  const asked = both.filter(({ id }) => !isDeepStrictEqual(typed(songsA.get(id)), typed(songsB.get(id))));
  const heard = worked.filter(({ id }) => !isDeepStrictEqual(a.notes(id)?.events, b.notes(id)?.events));
  const change = (x, y) => (x === y ? x : `${x} → ${y}`);

  // One column for each number that is another one somewhere: what is the same everywhere stands in the sums.
  const cells = ({ a: x, b: y }, [, of, digits]) => [shown(of(x), digits), shown(of(y), digits)];
  const columns = NUMBERS.filter((number) => both.some((pair) => new Set(cells(pair, number)).size > 1));

  const sums = NUMBERS.map(([head, of, digits]) => {
    const pairs = worked
      .map((pair) => [of(pair.a), of(pair.b)])
      .filter((pair) => pair.every(isNumber))
      .map((pair) => pair.map((x) => Number(x.toFixed(digits))));
    const sum = (i) =>
      shown(
        pairs.length ? pairs.reduce((total, pair) => total + pair[i], 0) / pairs.length : null,
        Math.max(digits, 1),
      );
    const count = (is) => pairs.filter(is).length;
    return [head, sum(0), sum(1), count(([x, y]) => y < x), count(([x, y]) => y === x), count(([x, y]) => y > x)];
  });

  return [
    [
      `${a.name}: version ${a.run.version}; ${settingsInWords(a.run)}`,
      `${b.name}: version ${b.run.version}; ${settingsInWords(b.run)}`,
      `What is different: ${other.length ? other.join('; ') : 'nothing in version and settings'}.`,
      ...(a.run.locked || b.run.locked ? ['These are the LOCKED songs.'] : []),
      `${songs(both.length)} in both.${left.length ? ` Not compared: ${left.map((id) => `${id} (${why(id)})`).join(', ')}.` : ''}`,
    ].join('\n'),
    ...(both.length
      ? [
          table([
            ['song', 'code', ...columns.map(([head]) => head), 'clean-up'],
            ...both.map((pair) => [
              pair.id,
              pair.a.error || pair.b.error ? NONE : code(pair),
              ...columns.map((number) => change(...cells(pair, number))),
              change(ending(pair.a), ending(pair.b)),
            ]),
          ]),
          table([
            [
              `${songs(worked.length)} that both have converted`,
              `${a.name}, average`,
              `${b.name}, average`,
              'less',
              'the same',
              'more',
            ],
            ...sums,
          ]),
          [
            `The code is the same, letter by letter: ${worked.filter((pair) => code(pair) === 'same').length} of ${worked.length}.`,
            `Failed only in ${a.name}: ${ids(both.filter((pair) => pair.a.error && !pair.b.error)) || 'none'}. Only in ${b.name}: ${ids(both.filter((pair) => !pair.a.error && pair.b.error)) || 'none'}.` +
              ` In both: ${ids(both.filter((pair) => pair.a.error && pair.b.error)) || 'none'}.`,
            ...(heard.length
              ? [
                  `The model has heard other notes in: ${ids(heard)}. What differs there need not come from the writing.`,
                ]
              : []),
            ...(asked.length ? [`Another tempo or wish was typed for: ${ids(asked)}.`] : []),
          ].join('\n'),
        ]
      : []),
  ].join('\n\n');
}
