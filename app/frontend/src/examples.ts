// examples.ts — the songs a visitor can try without a file of their own. The
// list is examples.json, and the backend reads the same one (its
// src/examples.mjs): it has these recordings already, so the page uploads
// nothing, and the marked part of each of them is converted beforehand. The
// recordings and where they come from: public/examples/README.md.
import list from './examples.json' with { type: 'json' };
import type { Part } from './lib/keep.ts';

export interface ExampleSong {
  id: string;
  title: string;
  by: string;
  /** its name in public/examples/ */
  file: string;
  /** how long the recording is */
  seconds: number;
  /** the part that is marked when the song opens: from a bar line to a bar line */
  part: [number, number];
  /** who made the recording, with the licence */
  credit: string;
}

export const EXAMPLE_SONGS = list as ExampleSong[];

/** What the backend calls the recording, in the place of the id of an upload. */
export const uploadIdOf = (song: ExampleSong) => `example:${song.id}`;

/** The example behind such an id; undefined for a visitor's own song. */
export const exampleOf = (uploadId: string | null | undefined): ExampleSong | undefined =>
  EXAMPLE_SONGS.find((song) => uploadIdOf(song) === uploadId);

/** The part to mark when the song with this id opens; null: the page decides. */
export const markedIn = (uploadId: string | null | undefined): Part | null => {
  const [start, end] = exampleOf(uploadId)?.part ?? [];
  return start === undefined || end === undefined ? null : { start, end };
};

/** Get the recording, to draw it and to play it. */
export async function fetchExample(song: ExampleSong): Promise<File> {
  const resp = await fetch(`/examples/${song.file}`);
  const blob = await resp.blob();
  // A server that does not have the file answers with the page itself.
  if (!resp.ok || !blob.type.startsWith('audio/')) throw new Error(`${song.file}: HTTP ${resp.status}, ${blob.type}`);
  return new File([blob], `${song.title}.mp3`, { type: blob.type });
}
