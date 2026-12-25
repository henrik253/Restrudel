// App — the state machine: idle -> loaded -> converting -> result. The
// waveform stays mounted (dimmed) through converting/result so "adjust the
// selection and reconvert" is always one step away.
//
// Everything that has to survive a reload lives in hooks/useConvert.ts; this
// file only picks the screen and renders it (the new frontend replaces the
// rendering, not the hooks).
import { useCallback, useMemo, useState } from 'react';
import styles from './App.module.css';
import { ConvertPanel } from './components/ConvertPanel';
import type { CodegenMode, ModelChoice } from './protocol';
import { DropZone } from './components/DropZone';
import { ErrorBanner } from './components/ErrorBanner';
import { ProgressStages } from './components/ProgressStages';
import { ResultView } from './components/ResultView';
import { TimeLabels } from './components/TimeLabels';
import { WaveformEditor, type Selection } from './components/WaveformEditor';
import { useConvert } from './hooks/useConvert';
import { isWorking } from './lib/jobstate';

type LocalError = { code: string; message: string } | null;

export default function App() {
  const { job, track, convert, pickFile, replaceFile, regenerate, cancel, preparing } = useConvert();
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [selection, setSelection] = useState<Selection>({ start: 0, end: 10 });
  const [prompt, setPrompt] = useState('');
  const [codegen, setCodegen] = useState<CodegenMode>('m2s+polish');
  // Debug/beta: transcription model override ('auto' = server default).
  const [model, setModel] = useState<ModelChoice>('auto');
  const [localError, setLocalError] = useState<LocalError>(null);
  const [errorDismissed, setErrorDismissed] = useState(false);

  const limits = job.hello?.limits ?? {
    minSnippetSec: 3,
    maxSnippetSec: 10,
    maxPromptChars: 2000,
    maxWavBytes: 700_000,
  };

  // 'cutting' and 'queued' are the server working on this job just as much as
  // 'transcribing' is — the page used to fall back to the convert button for a
  // moment during them. `restoring` is the blink after a reload, before the
  // server has answered which stage its job is in.
  const working = isWorking(job);

  const mode = useMemo(() => {
    if (!track.file) return 'idle' as const;
    if (working) return 'converting' as const;
    // The result of the previous selection stays up while a new one converts,
    // so "Transform selection" never leaves the page empty-handed.
    if (job.result) return 'result' as const;
    return 'loaded' as const;
  }, [track.file, working, job.result]);

  const error = localError ?? (job.error && !errorDismissed ? job.error : null);

  const onFile = useCallback(
    (f: File) => {
      setLocalError(null);
      setErrorDismissed(false);
      setAudioBuffer(null);
      pickFile(f);
    },
    [pickFile],
  );

  const onWaveReady = useCallback(
    (buffer: AudioBuffer, duration: number) => {
      if (duration < limits.minSnippetSec) {
        replaceFile();
        setLocalError({
          code: 'file_too_short',
          message: `That file is only ${duration.toFixed(1)} s — it needs at least ${limits.minSnippetSec} s.`,
        });
        return;
      }
      setAudioBuffer(buffer);
    },
    [limits.minSnippetSec, replaceFile],
  );

  const onDecodeError = useCallback(() => {
    replaceFile();
    setLocalError({ code: 'decode_failed', message: "Couldn't read this file — is it an mp3 or WAV?" });
  }, [replaceFile]);

  const startConvert = useCallback(async () => {
    if (!track.file) return;
    setLocalError(null);
    setErrorDismissed(false);
    const problem = await convert({
      selection,
      prompt,
      codegen,
      model,
      audioBuffer,
      maxWavBytes: limits.maxWavBytes,
    });
    if (problem) setLocalError(problem);
  }, [track.file, convert, selection, prompt, codegen, model, audioBuffer, limits.maxWavBytes]);

  const onReplaceFile = useCallback(() => {
    setAudioBuffer(null);
    setLocalError(null);
    setErrorDismissed(false);
    replaceFile();
  }, [replaceFile]);

  // What the page is doing right now — also the handle the reload test grabs.
  const stage = working ? (job.restoring ? 'restoring' : job.status) : track.progress !== null ? 'uploading' : mode;

  if (mode === 'idle') {
    return (
      <main className={styles.page} data-stage="idle">
        {error && (
          <div className={styles.idleError}>
            <ErrorBanner error={error} onDismiss={() => { setLocalError(null); setErrorDismissed(true); }} />
          </div>
        )}
        <DropZone onFile={onFile} />
        <footer className={styles.footer}>
          <span>sketch generator — the output is a starting point to edit, not a transcription</span>
        </footer>
      </main>
    );
  }

  return (
    <main
      className={styles.page}
      data-stage={stage}
      data-job={job.jobId ?? ''}
      data-upload={track.progress !== null ? track.progress.toFixed(2) : ''}
      data-restored={track.restored ? '1' : '0'}
    >
      <header className={styles.header}>
        <span className={styles.wordmark}>
          Restrudel <span className={styles.betaBadge}>beta</span>
        </span>
        <div className={styles.fileInfo}>
          {job.connection !== 'open' && <span className={styles.reconnect}>reconnecting …</span>}
          <span className={styles.fileName}>{track.file!.name}</span>
          <button className="btn btn-ghost" onClick={onReplaceFile}>
            Replace file
          </button>
        </div>
      </header>

      {error && (
        <ErrorBanner
          error={error}
          onDismiss={() => {
            setLocalError(null);
            setErrorDismissed(true);
          }}
        />
      )}

      <WaveformEditor
        file={track.file!}
        minLen={limits.minSnippetSec}
        maxLen={limits.maxSnippetSec}
        // Stays interactive while a result is shown: play the selection, move
        // it, and hit "Transform selection" — no separate reset step.
        active={mode === 'loaded' || mode === 'result'}
        onReady={onWaveReady}
        onDecodeError={onDecodeError}
        onSelectionChange={setSelection}
      />
      <TimeLabels
        start={selection.start}
        end={selection.end}
        minLen={limits.minSnippetSec}
        maxLen={limits.maxSnippetSec}
      />

      {mode === 'loaded' && (
        <ConvertPanel
          prompt={prompt}
          onPromptChange={setPrompt}
          codegen={codegen}
          onCodegenChange={setCodegen}
          model={model}
          onModelChange={setModel}
          onConvert={startConvert}
          disabled={!audioBuffer || job.connection !== 'open'}
          busy={preparing}
          uploadProgress={track.progress}
          maxPromptChars={limits.maxPromptChars}
        />
      )}

      {mode === 'converting' && (
        <ProgressStages job={job} transcriber={job.hello?.transcriber} onCancel={cancel} />
      )}

      {mode === 'result' && (
        <ResultView
          job={job}
          onRegenerate={(opts) => {
            setErrorDismissed(false);
            regenerate(opts);
          }}
          onTransform={startConvert}
          transformBusy={preparing}
          maxPromptChars={limits.maxPromptChars}
        />
      )}

      <footer className={styles.footer}>
        <span>
          Your song is stored in this browser for up to an hour, so a reload or a locked phone keeps
          your conversion. The stored copy is then deleted — at the latest the next time you open
          this page; “Replace file” deletes it right away.
        </span>
      </footer>
    </main>
  );
}
