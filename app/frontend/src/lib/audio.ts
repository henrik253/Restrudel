// audio.ts — cuts the selection in the browser and brings it to what the model
// expects (16 kHz mono). Only the fallback, for a song whose upload is not
// through: normally the server cuts (app/backend/src/lib/audio.mjs).

export const TARGET_SAMPLE_RATE = 16000;

/**
 * Slice [startSec, endSec) out of the buffer, downmix to mono and resample to
 * 16 kHz in one OfflineAudioContext render.
 */
export async function sliceAndResample(
  buffer: AudioBuffer,
  startSec: number,
  endSec: number,
): Promise<Float32Array> {
  const durationSec = endSec - startSec;
  const frames = Math.round(durationSec * TARGET_SAMPLE_RATE); // round, never ceil: trailing silence shifts density math
  const ctx = new OfflineAudioContext(1, frames, TARGET_SAMPLE_RATE);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.connect(ctx.destination);
  src.start(0, startSec, durationSec);
  const rendered = await ctx.startRendering();
  return rendered.getChannelData(0);
}
