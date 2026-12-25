// useTrack.ts — the song the visitor picked: upload it once, keep it on the
// device, and bring it back after a reload.
//
// Why a hook and not the screen: the new frontend takes this over unchanged.
//
// Two races live here, both of which used to show the wrong song:
//   * a second file is picked while the first is still uploading — the first
//     upload is aborted and its late answer is dropped by the pick token;
//   * an upload the server has forgotten (restart, an hour gone) — the kept
//     file is sent again, once, instead of asking the visitor for it.
import { useCallback, useEffect, useRef, useState } from 'react';
import { forgetAll, keepTrack, keepUploadId, keptTrack } from '../lib/keep';
import { uploadTrack } from '../lib/upload';

export interface TrackState {
  file: File | null;
  /** The id the server gave this song, once the upload is through. */
  uploadId: string | null;
  /** Length the server measured (null while we only have the file). */
  durationSec: number | null;
  /** 0…1 while the song is going up, null otherwise. */
  progress: number | null;
  /** This song came back from the device after a reload. */
  restored: boolean;
  /** The upload did not get through; conversion falls back to cutting here. */
  failed: boolean;
}

const EMPTY: TrackState = {
  file: null, uploadId: null, durationSec: null, progress: null, restored: false, failed: false,
};

export function useTrack() {
  const [state, setState] = useState<TrackState>(EMPTY);
  // Which pick the answers belong to. Bumped on every pick and on clear, so a
  // slow upload of a song that is no longer on screen cannot win a race.
  const pickId = useRef(0);
  const aborter = useRef<AbortController | null>(null);
  const fileRef = useRef<File | null>(null);
  fileRef.current = state.file;

  /** Send the song up; resolves with the new upload id, or null when it failed. */
  const send = useCallback(async (file: File, token: number): Promise<string | null> => {
    aborter.current?.abort();
    const ac = new AbortController();
    aborter.current = ac;
    setState((s) => (pickId.current === token ? { ...s, progress: 0, failed: false } : s));
    try {
      const res = await uploadTrack(file, {
        signal: ac.signal,
        onProgress: (p) => setState((s) => (pickId.current === token ? { ...s, progress: p } : s)),
      });
      if (pickId.current !== token) return null; // a newer song is on screen
      setState((s) => ({ ...s, uploadId: res.uploadId, durationSec: res.durationSec, progress: null, failed: false }));
      void keepUploadId(res.uploadId, res.durationSec);
      return res.uploadId;
    } catch (e) {
      if (pickId.current !== token) return null;
      setState((s) => ({ ...s, progress: null, failed: true }));
      // Not fatal: the conversion falls back to cutting in the browser.
      if ((e as { code?: string })?.code !== 'cancelled') {
        console.warn('upload failed, falling back to client-side cutting:', e);
      }
      return null;
    }
  }, []);

  /** A new song. Replaces whatever was here, on screen and on the device. */
  const pick = useCallback((file: File) => {
    const token = (pickId.current += 1);
    setState({ ...EMPTY, file });
    void keepTrack(file).catch(() => {});
    void send(file, token);
  }, [send]);

  /** "Replace file": the song leaves the screen and the device. */
  const clear = useCallback(() => {
    pickId.current += 1;
    aborter.current?.abort();
    aborter.current = null;
    setState(EMPTY);
    void forgetAll().catch(() => {});
  }, []);

  /**
   * The server does not know our upload any more. Send the same file again,
   * once, and answer with the new id so the conversion can be retried.
   */
  const sendAgain = useCallback(async (): Promise<string | null> => {
    const file = fileRef.current;
    if (!file) return null;
    return send(file, pickId.current);
  }, [send]);

  // After a reload: the song is back before the visitor notices it was gone.
  useEffect(() => {
    let alive = true;
    (async () => {
      const kept = await keptTrack().catch(() => null);
      if (!alive || !kept) return;
      // Only when nothing was picked in the meantime.
      if (pickId.current !== 0) return;
      setState({
        file: kept.file,
        uploadId: kept.uploadId,
        durationSec: kept.durationSec,
        progress: null,
        restored: true,
        failed: false,
      });
      // No upload id kept (the reload hit while it was still going up): send it.
      if (!kept.uploadId) void send(kept.file, pickId.current);
    })();
    return () => {
      alive = false;
    };
  }, [send]);

  return { track: state, pick, clear, sendAgain };
}
