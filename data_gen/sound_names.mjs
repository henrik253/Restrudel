#!/usr/bin/env node
/**
 * sound_names.mjs: writes sounds.json, the names of all sounds that strudel.cc has loaded
 * when it opens. generate.mjs asks only for these. Run it again when Strudel's banks change:
 *   node sound_names.mjs
 */
import { writeFileSync } from 'node:fs';
import gm from '@strudel/soundfonts/gm.mjs';

const BANKS = 'https://raw.githubusercontent.com/felixroos/dough-samples/main';
const names = async (url) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return Object.keys(await response.json()).filter((name) => !name.startsWith('_')); // "_base" is an address
};

const machines = {};
for (const name of await names(`${BANKS}/tidal-drum-machines.json`)) {
  const [, machine, sound] = name.match(/^(.+)_([^_]+)$/) ?? [];
  if (machine) (machines[machine] ??= []).push(sound);
}
const kit = await names('https://raw.githubusercontent.com/tidalcycles/uzu-drumkit/main/strudel.json');
const others = [...(await names(`${BANKS}/piano.json`)), ...(await names(`${BANKS}/vcsl.json`)), ...Object.keys(gm)];

const lines = (object) => Object.entries(object).map(([name, sounds]) => `    ${JSON.stringify(name)}: ${JSON.stringify(sounds.join(' '))}`);
writeFileSync(
  new URL('./sounds.json', import.meta.url),
  `{
  "about": "The sounds that strudel.cc has loaded when it opens, by name, without the synthesizers. Written by sound_names.mjs.",
  "kit": ${JSON.stringify(kit.join(' '))},
  "machines": {
${lines(machines).join(',\n')}
  },
  "others": ${JSON.stringify(others.sort().join(' '))}
}
`,
);
console.log(`${Object.keys(machines).length} drum machines, ${kit.length} drums without a machine, ${others.length} other sounds`);
