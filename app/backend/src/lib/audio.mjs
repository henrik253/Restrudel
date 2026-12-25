// audio.mjs — server-side audio inspection and snippet cutting via ffmpeg
// (roadmap A8). The browser used to do this; moving it here means a re-selection
// costs no re-upload, and the backend owns the canonical audio that the
// similarity score (A5) and opt-in storage (A6) both need.
import { runCommand } from './subprocess.mjs';

export const TARGET_SAMPLE_RATE = 16_000;

// Gain staging: modern masters sit at ~0 dBFS with true peaks ABOVE full
// scale, and both mp3 decoding and the 44.1→16 kHz resample materialize
// samples beyond ±1.0. Writing those straight to PCM16 flattens them into
// harmonic distortion across the whole spectrum — the transcriber then reads
// the distortion as notes. So the cut stays float32 through ffmpeg and ONE
// linear gain brings the peak to −1 dBFS before quantization here.
// The target is adjustable per job (Developer slider) within [−24, 0] dBFS.
export const DEFAULT_PEAK_DB = -1;
export const MIN_PEAK_DB = -24;
export const MAX_PEAK_DB = 0;
// Quiet snippets are boosted too (consistent model input level), but capped:
// unbounded up-gain would turn a near-silent selection into loud noise floor.
const MAX_BOOST = 10; // +20 dB

/** Requested target peak (dBFS) -> a safe linear amplitude. */
function targetPeakFor(targetPeakDb) {
  const db = Number.isFinite(targetPeakDb)
    ? Math.min(MAX_PEAK_DB, Math.max(MIN_PEAK_DB, targetPeakDb))
    : DEFAULT_PEAK_DB;
  return 10 ** (db / 20);
}

const unsupported = (m) => Object.assign(new Error(m), { code: 'unsupported_media' });

/** Probe duration (seconds) and format; throws `unsupported_media` if undecodable. */
export async function probeAudio(path, { ffprobeBin = 'ffprobe', timeoutMs = 30_000 } = {}) {
  let stdout;
  try {
    ({ stdout } = await runCommand(ffprobeBin, [
      '-v', 'error',
      '-select_streams', 'a:0',
      '-show_entries', 'format=duration,format_name:stream=codec_name,channels,sample_rate',
      '-of', 'json',
      path,
    ], { timeoutMs }));
  } catch (e) {
    throw unsupported(`could not read this audio file: ${String(e.message).slice(0, 200)}`);
  }

  let info;
  try {
    info = JSON.parse(stdout);
  } catch {
    throw unsupported('could not read this audio file (unexpected ffprobe output)');
  }
  const stream = info.streams?.[0];
  const durationSec = Number.parseFloat(info.format?.duration ?? '');
  if (!stream) throw unsupported('no audio stream found in this file');
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw unsupported('this file has no measurable audio duration');
  }
  return {
    durationSec,
    codec: stream.codec_name ?? null,
    channels: stream.channels ?? null,
    sampleRate: Number.parseInt(stream.sample_rate ?? '', 10) || null,
    format: info.format?.format_name ?? null,
  };
}

/**
 * Cut [startSec, endSec) and return it as a 16 kHz mono PCM16 WAV buffer —
 * exactly the model's input format, peak-normalized to −1 dBFS.
 *
 * `-ss` before `-i` seeks by keyframe (fast); for the accuracy a few seconds of
 * audio needs, it is placed AFTER `-i` so ffmpeg decodes and cuts precisely.
 */
export async function cutToWav(path, startSec, endSec, { ffmpegBin = 'ffmpeg', timeoutMs = 60_000, signal, targetPeakDb } = {}) {
  const duration = endSec - startSec;
  if (!(duration > 0)) throw new Error('snippet end must be after its start');

  const { stdout } = await runCommand(ffmpegBin, [
    '-v', 'error',
    '-i', path,
    '-ss', startSec.toFixed(3),
    '-t', duration.toFixed(3),
    '-ac', '1', // mono
    '-ar', String(TARGET_SAMPLE_RATE),
    '-c:a', 'pcm_f32le', // float: decoder/resample overs survive to be rescaled
    '-f', 'f32le', // bare samples: older ffmpeg versions write another WAV header
    'pipe:1',
  ], { timeoutMs, signal, encoding: 'buffer' });

  if (!stdout?.length) throw new Error('ffmpeg produced no audio for this selection');
  return encodeWavPcm16(stdout, TARGET_SAMPLE_RATE, targetPeakDb);
}

/** Bare mono float32 samples -> PCM16 mono WAV with the peak scaled to the target. */
export function encodeWavPcm16(floats, sampleRate, targetPeakDb = DEFAULT_PEAK_DB) {
  const n = Math.floor(floats.length / 4);

  let peak = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.abs(floats.readFloatLE(i * 4));
    if (a > peak) peak = a;
  }
  const gain = peak > 0 ? Math.min(targetPeakFor(targetPeakDb) / peak, MAX_BOOST) : 1;

  const out = Buffer.alloc(44 + n * 2);
  out.write('RIFF', 0, 'ascii');
  out.writeUInt32LE(36 + n * 2, 4);
  out.write('WAVE', 8, 'ascii');
  out.write('fmt ', 12, 'ascii');
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20); // PCM
  out.writeUInt16LE(1, 22); // mono
  out.writeUInt32LE(sampleRate, 24);
  out.writeUInt32LE(sampleRate * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write('data', 36, 'ascii');
  out.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, floats.readFloatLE(i * 4) * gain));
    out.writeInt16LE(Math.round(s < 0 ? s * 0x8000 : s * 0x7fff), 44 + i * 2);
  }
  return out;
}
