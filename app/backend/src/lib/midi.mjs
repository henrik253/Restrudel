// midi.mjs — what the model has heard as a MIDI file, to listen to it or to open it in another program.
import toneMidi from '@tonejs/midi'; // CJS package — no named ESM exports

const DRUMS = 9; // the channel that every player keeps for them

/** @param {import('../events.mjs').NoteEvent[]} events each at its time in the clip, whatever the tempo */
export function midiOf(events, bpm) {
  const midi = new toneMidi.Midi();
  midi.header.setTempo(bpm);
  const tracks = new Map(); // one per instrument
  for (const { onset, duration, pitch, velocity, channel, program = 0 } of events) {
    const name = channel === 'drums' ? 'drums' : program;
    if (!tracks.has(name)) {
      const track = midi.addTrack();
      const others = [...tracks.keys()].filter((key) => key !== 'drums').length % 15;
      track.channel = name === 'drums' ? DRUMS : others + (others >= DRUMS ? 1 : 0);
      if (name !== 'drums') track.instrument.number = program;
      tracks.set(name, track);
    }
    tracks.get(name).addNote({ midi: pitch, time: onset, duration, velocity: velocity / 127 });
  }
  return Buffer.from(midi.toArray());
}
