// useTrack.ts — the song the visitor picked: upload it once, keep it on the
// device, and bring it back after a reload.
//
// Why a hook and not the screen: the new frontend takes this over unchanged.
//
// Three races live here, all of which could show the wrong song:
//   * a second file is picked while the first is still uploading — the first
//     upload is aborted and its late answer is dropped by the pick token;
//   * an upload the server has forgotten (restart, an hour gone) — the kept
//     file is sent again, once, instead of asking the visitor for it;
//   * a second tab picks another song — this tab leaves that one alone, and
//     does not take it for its own after a reload (lib/keep.ts, savedAt).
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  forgetAll, forgetWhenStale, keepTrack, keepUploadId, keptTrack, rememberedSong, rememberSong, type ForgetTimer,
} from '../lib/keep';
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
  // The moment this song was picked: its name in the store.
  const savedAt = useRef<number | null>(null);
  // The hour the footer promises, kept by a timer and not only by a check on
  // the next visit: when it is up, the song leaves this device.
  const forgetAt = useRef<ForgetTimer | null>(null);
  /** From here on this is the song of this tab. */
  const own = useCallback((at: number) => {
    savedAt.current = at;
    rememberSong(at);
    forgetAt.current?.stop();
    forgetAt.current = forgetWhenStale(at);
  }, []);
  useEffect(() => () => forgetAt.current?.stop(), []);

  /** Send the song up; resolves with the new upload id, or null when it failed. */
  const send = useCallback(async (file: File, token: number): Promise<string | null> => {
    aborter.current?.abort();
    const ac = new AbortController();
    aborter.current = ac;
    // An id from before is worth nothing now; without one, a conversion in the
    // meantime is cut here instead of asking the server for a song it lost.
    setState((s) => (pickId.current === token ? { ...s, uploadId: null, progress: 0, failed: false } : s));
    try {
      const res = await uploadTrack(file, {
        signal: ac.signal,
        onProgress: (p) => setState((s) => (pickId.current === token ? { ...s, progress: p } : s)),
      });
      if (pickId.current !== token) return null; // a newer song is on screen
      setState((s) => ({ ...s, uploadId: res.uploadId, durationSec: res.durationSec, progress: null, failed: false }));
      if (savedAt.current !== null) void keepUploadId(savedAt.current, res.uploadId, res.durationSec);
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
    const at = Date.now();
    setState({ ...EMPTY, file });
    void keepTrack(file, at).catch(() => {});
    own(at);
    void send(file, token);
  }, [own, send]);

  /** "Replace file": the song leaves the screen and the device. */
  const clear = useCallback(() => {
    pickId.current += 1;
    aborter.current?.abort();
    aborter.current = null;
    forgetAt.current?.stop();
    forgetAt.current = null;
    setState(EMPTY);
    if (savedAt.current !== null) void forgetAll(savedAt.current).catch(() => {});
    savedAt.current = null;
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
      // Another tab has picked a song since: this tab's own is gone, and its job
      // must not be shown next to the other one. A new tab has no note and may
      // take the song as it is.
      const mine = rememberedSong();
      if (mine !== null && mine !== kept.savedAt) return;
      // The hour runs from when the song was first kept, not from this reload.
      own(kept.savedAt);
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
  }, [own, send]);

  return { track: state, pick, clear, sendAgain };
}
