// cli.mjs — `npm run convert`: songs to code on the command line, with the steps of the website (run.mjs).
import { constants, getPriority, setPriority } from 'node:os';
import { basename, dirname, extname, relative, resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

import { CODEGEN_MODES, normalizeMode } from './codegen/index.mjs';
import { loadConfig } from './config.mjs';
import { MODELS } from './models.mjs';
import { DEFAULT_MODEL_CHOICE, MODEL_CHOICES } from './protocol.mjs';
import { compare, report, settingsInWords, songs as count } from './report.mjs';
import { chosen, openRun, readRun, recordings, settingsOf, versionOf } from './run.mjs';

const USAGE = `Songs to Strudel code, with the same steps as on the website.

  npm run convert -- SONGS.json --out FOLDER       a list of songs
  npm run convert -- SONG.mp3 --out FOLDER         one song: --start 30 --length 8 --tempo 128 --prompt "darker bass"
  npm run convert -- --notes RUN --out FOLDER      once more from the notes of an earlier run, nobody listens
  npm run convert -- --compare RUN RUN             two runs, song by song

  --limit 1            so many dollars at most for this run; the same command goes on where it has stopped
  --locked             the locked songs of the list, and only them
  --codegen WAY        ${CODEGEN_MODES.join(', ')}
  --model CHECKPOINT   ${MODEL_CHOICES.join(', ')}

Everything else is a setting of the server: app/backend/.env, or in front of the command.`;

const OPTIONS = {
  out: { type: 'string' },
  notes: { type: 'string' },
  compare: { type: 'boolean' },
  limit: { type: 'string', default: '1' },
  locked: { type: 'boolean', default: false },
  codegen: { type: 'string' },
  model: { type: 'string', default: DEFAULT_MODEL_CHOICE },
  start: { type: 'string' },
  length: { type: 'string' },
  tempo: { type: 'string' },
  prompt: { type: 'string' },
  help: { type: 'boolean' },
};

const usd = (amount) => `$${Number(amount.toFixed(4))}`;

/** What to say when a run has ended before its last song. */
const ENDED = {
  limit: ({ spentUsd, each }, limitUsd) =>
    `Stopped at the limit: about ${usd(spentUsd())} of ${usd(limitUsd)} are spent, and the next song can cost ${usd(each)}. The same command with a higher --limit goes on.`,
  failing: () => 'Stopped: three songs in a row came to nothing, and it was not their fault. The same command goes on.',
  disk: () => 'Stopped: the folder cannot be written any more. The same command goes on.',
  stopped: () => 'Stopped. The same command goes on.',
};

/** The server takes its usual way for a word it does not know. Here nobody would notice. */
function oneOf(name, word, words) {
  if (!words.includes(word)) throw new Error(`--${name} has to be one of: ${words.join(', ')}`);
  return word;
}

/** The one song of the command line, as a list says it. */
function oneSong(file, { start, length, tempo, prompt }) {
  const id =
    basename(file, extname(file))
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'song';
  const numbers = Object.entries({ start, length, tempo })
    .filter(([, text]) => text !== undefined)
    .map(([name, text]) => [name, Number(text || NaN)]);
  return { id, file, ...Object.fromEntries(numbers), ...(prompt === undefined ? {} : { prompt }) };
}

/** Which songs, and where their notes or their recordings are. */
async function whatToConvert([file, ...more], values, config, at) {
  const { locked } = values;
  const given = ['start', 'length', 'tempo', 'prompt'].filter((name) => values[name] !== undefined);
  if (values.notes !== undefined) {
    if (file !== undefined || given.length)
      throw new Error('With --notes the songs are those of the earlier run, with everything that was asked of them.');
    const stored = readRun(at(values.notes));
    if (stored.run.locked && !locked) throw new Error('That run has the locked songs. Say --locked, if you want them.');
    const songs = stored.run.songs.filter(({ id }) => stored.notes(id)?.events.length);
    if (!songs.length) throw new Error(`There are no notes in ${stored.name}.`);
    return { stored, songs, locked: stored.run.locked, leftOut: 0, without: stored.run.songs.length - songs.length };
  }
  if (file === undefined || more.length) throw new Error('Name one list of songs, or one song.');
  if (extname(file) !== '.json') {
    const { songs } = chosen([oneSong(at(file), values)]);
    return { ...(await recordings(songs, '/', config)), locked: false, leftOut: 0 };
  }
  if (given.length) throw new Error(`What is asked of a song stands in the list: ${given.join(', ')}`);
  const { songs, leftOut } = chosen(JSON.parse(readFileSync(at(file), 'utf8')), { locked });
  if (!songs.length)
    throw new Error(
      locked ? 'No song on this list is locked.' : 'All songs on this list are locked. --locked runs them.',
    );
  return { ...(await recordings(songs, dirname(at(file)), config)), locked, leftOut };
}

/**
 * @param {string[]} argv
 * @param {object} [world] `env`: the settings; `say`: one line for the terminal; `onStop`: gets a function that stops the run
 * @returns {Promise<number>} the exit code. 0: every song had its turn
 */
export async function main(argv, { env = process.env, say = console.log, onStop = () => {} } = {}) {
  const { values, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  if (values.help || !argv.length) {
    say(USAGE);
    return values.help ? 0 : 1;
  }
  // npm goes to app/backend first. A path is meant from where the person is.
  const at = (path) => resolve(env.INIT_CWD ?? process.cwd(), path);
  if (values.compare) {
    if (positionals.length !== 2) throw new Error('--compare needs the folders of two runs.');
    say(compare(...positionals.map((dir) => readRun(at(dir)))));
    return 0;
  }

  const config = { ...loadConfig(env), logLevel: 'warn' }; // why a song has failed, and no more
  const limitUsd = Number(values.limit || NaN);
  if (!(Number.isFinite(limitUsd) && limitUsd >= 0))
    throw new Error('--limit has to be a number of dollars, like 2 or 0.5');
  if (!values.out) throw new Error('--out is missing: the folder for this run.');
  const out = at(values.out);
  // A run holds the notes and the code of other people's songs, and this repository is public.
  if (!relative(config.repoRoot, out).startsWith('..'))
    throw new Error('The folder of a run has to be outside of the repository.');

  const { stored, songs, paths, locked, leftOut, without } = await whatToConvert(positionals, values, config, at);
  const { listening, writing } = settingsOf(config, {
    codegen: oneOf('codegen', values.codegen ?? normalizeMode(config.defaultCodegen), CODEGEN_MODES),
    model: oneOf('model', values.model, MODEL_CHOICES),
  });
  const asked = {
    version: await versionOf(config),
    listening: stored ? stored.run.listening : listening,
    writing,
    notesOf: stored ? stored.name : null,
    locked,
    leftOut,
    songs,
  };
  const run = openRun({ config, out, asked, paths, stored, limitUsd });
  const todo = songs.length - run.done;
  say(
    [
      `${count(songs.length)}${locked ? ', LOCKED ones' : ''}${run.done ? `, ${run.done} done already` : ''}: ${settingsInWords(asked)}`,
      ...(stored ? [] : [`${config.transcriber}: ${MODELS[config.transcriber].about}`]),
      ...(leftOut ? [`Not in this run: ${count(leftOut)} of the list, ${locked ? 'not locked' : 'locked'}.`] : []),
      ...(without ? [`Not in this run: ${count(without)} without notes in ${stored.name}.`] : []),
      run.each
        ? `This can cost up to ${usd(run.each)} for each song, ${usd(todo * run.each)} for ${todo}. It stops at ${usd(limitUsd)}${run.spentUsd() ? `, and ${usd(run.spentUsd())} are spent already` : ''}.`
        : 'This costs nothing.',
    ].join('\n'),
  );
  onStop(run.stop);

  const width = String(songs.length).length;
  const ended = await run.go((row, turn) => {
    const seconds = Number(((row.listening ?? 0) + (row.writing ?? 0)).toFixed(1));
    say(
      `${String(turn).padStart(width)}/${songs.length} ${row.id}: ${row.error ?? `${row.heard} notes heard, ${row.written ?? '?'} written`}, ${seconds} s, ${usd(row.usd)}`,
    );
  });
  if (ended !== 'through') say(ENDED[ended](run, limitUsd));
  const { name, run: asRun, rows } = readRun(out);
  say(`\n${report({ name, run: asRun, rows })}\n\nThe folder: ${out}`);
  return ended === 'through' ? 0 : 1;
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop());
if (isMain) {
  // Next to a server, its visitors go first. Nobody may move forward, so whoever is further behind stays there.
  setPriority(Math.max(getPriority(), constants.priority.PRIORITY_BELOW_NORMAL));
  const onStop = (stop) => {
    let since = null;
    const asked = () => {
      // One Ctrl-C arrives twice, from the terminal and from npm. A second one does not wait for anything.
      if (since !== null && Date.now() - since > 1000) process.exit(1);
      if (since === null) stop();
      since ??= Date.now();
    };
    for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, asked);
  };
  process.exitCode = await main(process.argv.slice(2), { onStop }).catch((e) => {
    console.error(e.message);
    return 1;
  });
}
