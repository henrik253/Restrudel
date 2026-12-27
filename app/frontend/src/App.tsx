// App — the state machine: idle -> loaded -> converting -> result. The
// waveform stays mounted (dimmed) through converting/result so "adjust the
// selection and reconvert" is always one step away.
//
// Everything that has to survive a reload lives in lib/conversion.ts; this
// file only picks the screen and renders it.
import { useCallback, useEffect, useMemo, useState } from 'react';
import styles from './App.module.css';
import { ConvertPanel } from './components/ConvertPanel';
import type { CodegenMode, ModelChoice } from './protocol';
import { DropZone } from './components/DropZone';
import { ErrorBanner } from './components/ErrorBanner';
import { ProgressStages } from './components/ProgressStages';
import { ResultView } from './components/ResultView';
import { TimeLabels } from './components/TimeLabels';
import { WaveformEditor, type Selection } from './components/WaveformEditor';
import { creditOf, exampleOf, markedIn } from './examples';
import { useConvert } from './hooks/useConvert';
import { isWorking } from './lib/jobstate';
import { DEFAULT_PEAK_DB } from './lib/wav';

type LocalError = { code: string; message: string } | null;

export default function App() {
  const { job, track, repairing, convert, pickFile, replaceFile, regenerate, cancel, preparing } = useConvert();
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [selection, setSelection] = useState<Selection>({ start: 0, end: 10 });
  const [prompt, setPrompt] = useState('');
  const [codegen, setCodegen] = useState<CodegenMode>('m2s+polish');
  // Debug/beta: transcription model override ('auto' = server default).
  const [model, setModel] = useState<ModelChoice>('auto');
  // Debug/beta: target peak (dBFS) for the snippet normalization.
  const [peakDb, setPeakDb] = useState<number>(DEFAULT_PEAK_DB);
  const [localError, setLocalError] = useState<LocalError>(null);
  const [errorDismissed, setErrorDismissed] = useState(false);

  const limits = job.hello?.limits ?? {
    minSnippetSec: 3,
    maxSnippetSec: 10,
    maxPromptChars: 2000,
    maxWavBytes: 700_000,
  };

  // Everything between the tap and the result, including the moments without a
  // stage of their own (see isWorking) and a song that is being sent again.
  const working = isWorking(job) || repairing;
  // "Regenerate" writes the code of the result on the screen again; anything
  // else that is working makes a new result.
  const rewriting = working && job.result !== null && job.result.jobId === job.jobId;

  const mode = useMemo(() => {
    if (!track.file) return 'idle' as const;
    // The result stays up while the next one is made: its music keeps playing,
    // and what the visitor typed into the code is not lost.
    if (job.result) return 'result' as const;
    if (working) return 'converting' as const;
    return 'loaded' as const;
  }, [track.file, working, job.result]);

  const error = localError ?? (job.error && !errorDismissed && !repairing ? job.error : null);

  // The code will stand in Strudel's own editor, which is a big download. It
  // comes while the visitor looks at the waveform: the code of an example can be
  // here before it otherwise. When it does not come, StrudelRepl says so.
  const hasSong = track.file !== null;
  useEffect(() => {
    if (hasSong) void import('@strudel/repl').catch(() => {});
  }, [hasSong]);

  const onFile = useCallback(
    (f: File, known?: string) => {
      setLocalError(null);
      setErrorDismissed(false);
      setAudioBuffer(null);
      pickFile(f, known);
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
      peakDb,
      audioBuffer,
      maxWavBytes: limits.maxWavBytes,
    });
    if (problem) setLocalError(problem);
  }, [track.file, convert, selection, prompt, codegen, model, peakDb, audioBuffer, limits.maxWavBytes]);

  const onReplaceFile = useCallback(() => {
    setAudioBuffer(null);
    setLocalError(null);
    setErrorDismissed(false);
    replaceFile();
  }, [replaceFile]);

  const example = exampleOf(track.uploadId);
  // No money for a new conversion. The examples are converted already; the code
  // on the screen (writing it again was refused) has no use for that advice.
  const examplesOpen = error?.code === 'budget_used' && !example && (!job.result || job.result.jobId !== job.jobId);

  // What the page is doing right now — also the handle the browser tests grab.
  const stage = job.restoring ? 'restoring'
    : job.pendingRequestId ? 'sending'
      : isWorking(job) ? job.status
        : track.progress !== null ? 'uploading' : mode;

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
          more={examplesOpen ? 'The examples still open: “Replace file” leads to them.' : undefined}
          onDismiss={() => {
            setLocalError(null);
            setErrorDismissed(true);
          }}
        />
      )}

      <WaveformEditor
        file={track.file!}
        marked={markedIn(track.uploadId)}
        minLen={limits.minSnippetSec}
        maxLen={limits.maxSnippetSec}
        // Stays interactive while a result is shown: play the selection, move
        // it, and hit "Transform selection" — no separate reset step.
        active={mode === 'loaded' || mode === 'result'}
        peakDb={peakDb}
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
      {example && (
        <p className={styles.credit}>
          {creditOf(example).map(({ text, href }) => (href
            ? <a key={text} href={href} target="_blank" rel="noreferrer">{text}</a>
            : text))}
        </p>
      )}

      {mode === 'loaded' && (
        <ConvertPanel
          prompt={prompt}
          onPromptChange={setPrompt}
          codegen={codegen}
          onCodegenChange={setCodegen}
          model={model}
          peakDb={peakDb}
          onPeakDbChange={setPeakDb}
          onModelChange={setModel}
          onConvert={startConvert}
          disabled={!audioBuffer || job.connection !== 'open'}
          busy={preparing}
          uploadProgress={track.progress}
          maxPromptChars={limits.maxPromptChars}
        />
      )}

      {working && !rewriting && (
        <ProgressStages
          job={job}
          resending={repairing ? track.progress ?? 0 : null}
          transcriber={job.hello?.transcriber}
          onCancel={cancel}
        />
      )}

      {mode === 'result' && (
        <ResultView
          job={job}
          busy={working}
          rewriting={rewriting}
          onRegenerate={(opts) => {
            setErrorDismissed(false);
            regenerate(opts);
          }}
          onTransform={startConvert}
          canTransform={audioBuffer !== null}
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
