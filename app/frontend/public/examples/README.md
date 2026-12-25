# The example songs

Recordings that a visitor can try without a file of their own. The list of them
is [`src/examples.json`](../../src/examples.json); the page and the backend read
the same one.

| File | What it is | Where the sounds come from |
|---|---|---|
| `fur-elise-piano.mp3` | Ludwig van Beethoven, Für Elise (WoO 59), the first 22 bars without the repeat. Beethoven died in 1827, the notes are in the public domain. | Piano: [Salamander Grand Piano](https://archive.org/details/SalamanderGrandPianoV3) by Alexander Holm, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) |
| `open-window.mp3` | Open Window, a beat written for Restrudel. | Piano: the same. Snare and hi-hat: [Versilian Community Sample Library](https://github.com/sgossner/VCSL), [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Bass and kick are synthesized, no recording. |

Nobody plays here: both were rendered by Strudel's own engine from the scores in
[`data_gen/examples/`](../../../../data_gen/examples). The only change to the
sounds is the mixing. The piano is the one that `sound("piano")` plays in Strudel
([its licence there](https://github.com/felixroos/dough-samples#piano)).

The notes of Für Elise are those of the public domain edition
[no. 931](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=931) of the
Mutopia Project. A program compared all 147 with its MIDI file: same pitch, same
time.

## Make them again

```bash
cd data_gen
DS=https://raw.githubusercontent.com/felixroos/dough-samples/main
node render_offline.mjs --file examples/fur-elise.js   --cycles 22 --tail 1.8 --samples $DS/piano.json --out fur-elise.wav
node render_offline.mjs --file examples/open-window.js --cycles 12 --tail 1.6 --samples $DS/piano.json,$DS/vcsl.json --out open-window.wav
```

Then to mp3 with ffmpeg (96 and 112 kbit/s), as loud as it goes without
clipping: the highest peak of the finished mp3 is at −1 dBFS. The credit goes into
the tags, with the address of each licence. This changes the tags and leaves the
sound as it is:

```bash
ffmpeg -i in.mp3 -map 0:a -c copy -id3v2_version 3 -metadata comment="…" out.mp3
```

## Add a song

1. **The rights first.** Only recordings whose licence allows it, looked up where
   they come from. Write down player, licence and link in the table above, in the
   tags of the file, and in one sentence as `credit` in the list: the page shows
   it, and the name of the licence is a link (`LICENCES` in `src/examples.ts`).
2. The file here: mp3, 20 to 30 seconds, well under 500 KB. **A new recording gets
   a new file name**, because browsers keep the old one.
3. An entry in `src/examples.json`. `seconds` is the length of the file (a test
   compares them). `part` is what is marked when the song opens: 3 to 10 seconds
   that begin exactly on a beat and are whole bars of 4/4, because the converter
   takes the first sample as the first beat. (Three bars of 4/4 are eight bars of
   3/8; that is how Für Elise fits.)
4. After the deploy, `npm run examples` in `app/backend` has it converted once, so
   that it opens at once for everybody (deploy/README.md).
