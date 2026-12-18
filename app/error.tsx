'use client';

/**
 * Error Boundary Component for App Router
 * Catches errors in the application and provides recovery options
 */

import { useEffect } from 'react';
import { SUPPORT_EMAIL } from '@/lib/config/support';
import styles from '@/styles/StatusPage.module.css';

interface AppErrorProps {
  readonly error: Error & { digest?: string };
  readonly reset: () => void;
}

export default function AppError({ error, reset }: AppErrorProps) {
  useEffect(() => {
    // Structured error telemetry for debugging production issues
    console.error('[AppError] Page-level error caught:', {
      message: error.message,
      digest: error.digest,
      stack: error.stack,
      timestamp: new Date().toISOString(),
      url: typeof window !== 'undefined' ? window.location.href : 'unknown',
    });
  }, [error]);

  return (
    <main id="main-content" className={styles.page} tabIndex={-1}>
      <div className={styles.card}>
        {/* role=alert on <main> would replace its landmark role, so the alert is the message. */}
        <div role="alert">
          <h1 className={styles.title}>Something went wrong</h1>
          <p className={styles.text}>
            An unexpected error occurred. Please try again
            {SUPPORT_EMAIL ? ' or contact support if the problem persists.' : '.'}
          </p>
        </div>

        {/* Error details (development only) */}
        {process.env.NODE_ENV === 'development' && (
          <div className={styles.details}>
            <p className={styles.small}>Error details:</p>
            <pre>{error.message}</pre>
            {error.digest && <p className={styles.small}>Error ID: {error.digest}</p>}
          </div>
        )}

        <div className={styles.actions}>
          <button type="button" onClick={reset} className={styles.primary}>
            Try again
          </button>
          <a href="/" className={styles.secondary}>
            Go home
          </a>
        </div>

        {SUPPORT_EMAIL && (
          <p className={`${styles.small} ${styles.support}`}>
            If this problem persists, please <a href={`mailto:${SUPPORT_EMAIL}`}>contact support</a>
            .
          </p>
        )}
      </div>
    </main>
  );
}
