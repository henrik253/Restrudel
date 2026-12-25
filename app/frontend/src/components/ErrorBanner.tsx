// ErrorBanner — one consistent place for problems, in plain language.
import { useEffect, useRef } from 'react';
import { isRefusal, sentenceFor } from '../lib/errors';
import styles from './ErrorBanner.module.css';

export function ErrorBanner({
  error,
  onDismiss,
}: {
  error: { code: string; message: string };
  onDismiss: () => void;
}) {
  const friendly = sentenceFor(error);
  const banner = useRef<HTMLDivElement>(null);
  // "Regenerate" is far below this banner: without scrolling, a refusal looks as if nothing happened.
  useEffect(() => {
    if (isRefusal(error.code)) banner.current?.scrollIntoView({ block: 'center' });
  }, [error]);
  return (
    <div className={styles.banner} role="alert" ref={banner}>
      <span>
        {friendly ?? 'Something went wrong.'}
        {!friendly && error.message ? <span className={styles.detail}> {error.message}</span> : null}
      </span>
      <button className={styles.dismiss} onClick={onDismiss} aria-label="Dismiss">
        ✕
      </button>
    </div>
  );
}
