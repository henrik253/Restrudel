// how-it-works.mjs FOLDER [WORDS]: what the picture in the README needs of one piece of the library, made by the page's
// own programs: piece.json (notes and code) and figure.raw (its figure, RGBA). Node 22.18 or newer.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const APP = new URL(process.env.APP ?? '../../app/frontend/', import.meta.url);
const { library } = await import(new URL('src/sketch/library.ts', APP));
const { writeCode } = await import(new URL('src/sketch/write.js', APP));
const { engrave } = await import(new URL('src/sketch/small.js', APP));

const [, , folder, words = 'mountain king'] = process.argv;
const { find, open } = library(async (name) => JSON.parse(readFileSync(new URL(`public/library/${name}`, APP), 'utf8')));
const { found } = await find(words);
const { piece } = found[0];
const score = await open(piece.id);
mkdirSync(folder, { recursive: true });
writeFileSync(`${folder}/piece.json`, JSON.stringify({ notes: score.notes, line: score.line, code: writeCode(score).code }));
writeFileSync(`${folder}/figure.raw`, engrave({ ...piece.figure }, 528, true));
console.log(piece.title, '|', piece.by);
