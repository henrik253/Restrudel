// What write.js gives to the TypeScript modules. What it does and what the parts of a score are: write.js and README.md.
import type { Score } from './score.ts';

/** A copy of the score with its code, and with the places of the notes in the code. */
export function writeCode<S extends Omit<Score, 'code' | 'spots'>>(score: S): S & Pick<Score, 'code' | 'spots'>;
