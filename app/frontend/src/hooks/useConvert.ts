// useConvert.ts — one hook for "a song becomes code": the socket and the job
// (useJob) plus the song on the device (useTrack), and the three rules that
// need both of them.
//
//   1. Convert a range of the uploaded song; cut in the browser only while the
//      upload is still going up or has failed.
//   2. If the server has forgotten the upload (a restart, or the hour is up),
//      send the kept file again — once per song — and convert again by itself,
//      instead of the dead end "that upload has expired". If it does not get
//      through, rule 1 cuts the selection here.
//   3. "Replace file" cancels the running conversion and takes the old song off
//      the device, so a new song can never show the old song's code.
//
// The screens call this hook and render; the new frontend takes it over as is.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CodegenMode, ModelChoice } from '../protocol';
import { useJob } from './useJob';
import { useTrack } from './useTrack';
import { sliceAndResample, TARGET_SAMPLE_RATE } from '../lib/audio';
import { encodeWavPcm16Mono } from '../lib/wav';

export interface ConvertRequest {
  selection: { start: number; end: number };
  prompt?: string;
  codegen: CodegenMode;
  model: ModelChoice;
  /** Peak level the snippet is brought to (dBFS), see lib/wav.ts. */
  peakDb: number;
  /** Only needed when the upload is not through: then we cut here. */
  audioBuffer?: AudioBuffer | null;
  maxWavBytes: number;
}

export function useConvert() {
  const { state: job, createJob, createJobFromUpload, regenerate, cancel, reset } = useJob();
  const { track, pick, clear, sendAgain } = useTrack();
  const lastRequest = useRef<ConvertRequest | null>(null);
  /** The one re-upload this song gets. */
  const retryUsed = useRef(false);
  /** True while the browser is cutting a snippet itself (the fallback path). */
  const [preparing, setPreparing] = useState(false);

  const convertWith = useCallback(
    async (req: ConvertRequest, uploadId: string | null): Promise<{ code: string; message: string } | null> => {
      lastRequest.current = req;
      if (uploadId) {
        createJobFromUpload({
          requestId: crypto.randomUUID(),
          uploadId,
          prompt: req.prompt || undefined,
          codegen: req.codegen,
          model: req.model,
          peakDb: req.peakDb,
          snippet: { selStartSec: req.selection.start, selEndSec: req.selection.end },
        });
        return null;
      }
      // Fallback: the upload is still running or failed — cut in the browser.
      if (!req.audioBuffer) return { code: 'prepare_failed', message: 'Could not prepare the audio snippet.' };
      setPreparing(true);
      try {
        const samples = await sliceAndResample(req.audioBuffer, req.selection.start, req.selection.end);
        const wav = encodeWavPcm16Mono(samples, TARGET_SAMPLE_RATE, req.peakDb);
        if (wav.byteLength > req.maxWavBytes) return { code: 'payload_too_large', message: '' };
        createJob(
          {
            requestId: crypto.randomUUID(),
            prompt: req.prompt || undefined,
            codegen: req.codegen,
            model: req.model,
            peakDb: req.peakDb,
            snippet: {
              selStartSec: req.selection.start,
              selEndSec: req.selection.end,
              sourceName: track.file?.name,
              sourceDurationSec: req.audioBuffer.duration,
            },
          },
          wav,
        );
        return null;
      } catch {
        return { code: 'prepare_failed', message: 'Could not prepare the audio snippet.' };
      } finally {
        setPreparing(false);
      }
    },
    [createJob, createJobFromUpload, track.file],
  );

  const convert = useCallback(
    (req: ConvertRequest) => convertWith(req, track.uploadId),
    [convertWith, track.uploadId],
  );

  /** Stop the conversion, also one that would start by itself (rule 2). */
  const stop = useCallback(() => {
    lastRequest.current = null;
    cancel();
  }, [cancel]);

  /** A new song: everything about the old one goes, including its retry. */
  const pickFile = useCallback(
    (file: File) => {
      stop();
      reset();
      retryUsed.current = false;
      pick(file);
    },
    [pick, reset, stop],
  );

  /** "Replace file" — stop the conversion, forget the song on this device. */
  const replaceFile = useCallback(() => {
    stop();
    reset();
    clear();
    retryUsed.current = false;
  }, [clear, reset, stop]);

  // Rule 2: an upload the server does not know gets sent again, once.
  useEffect(() => {
    if (job.error?.code !== 'upload_not_found') return;
    if (retryUsed.current || !lastRequest.current || !track.file) return;
    retryUsed.current = true;
    const req = lastRequest.current;
    (async () => {
      const uploadId = await sendAgain();
      // Not when the visitor has stopped it or picked another song meanwhile.
      if (lastRequest.current === req) await convertWith(req, uploadId);
    })();
  }, [job.error, track.file, sendAgain, convertWith]);

  // While the song goes up again by itself there is nothing for the visitor to
  // do: the page shows the progress, not the error that started it.
  const repairing = job.error?.code === 'upload_not_found' && lastRequest.current !== null
    && track.file !== null && (!retryUsed.current || track.progress !== null);

  return {
    job,
    track,
    /** The server had lost the song, and it is being sent again. */
    repairing,
    convert,
    pickFile,
    replaceFile,
    regenerate,
    cancel: stop,
    preparing,
  };
}
