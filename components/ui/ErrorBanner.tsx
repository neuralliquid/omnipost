'use client';

/**
 * ErrorBanner
 *
 * The shared way to tell the user an action or load failed, in place, next to what failed.
 * It is announced to screen readers, says what happened, and offers Try again and/or Dismiss.
 * Use a toast only for passing notices; a failure the user has to act on belongs here.
 */

import React, { useEffect, useRef, useState } from 'react';
import styles from '@/styles/ErrorBanner.module.css';

export type ErrorBannerVariant = 'error' | 'warning';

export interface ErrorBannerProps {
  /** What happened, for example "The campaign could not be deleted." */
  message: React.ReactNode;
  /** Optional short heading above the message. */
  title?: React.ReactNode;
  /**
   * `error` (default) is announced at once (role="alert").
   * `warning` is announced politely (role="status"), for things like stale data.
   */
  variant?: ErrorBannerVariant;
  /** Shows a Try again button. A returned promise keeps the button busy until it settles. */
  onRetry?: () => unknown;
  retryLabel?: string;
  retryingLabel?: string;
  /** Overrides the banner's own tracking of a retry in progress. */
  retrying?: boolean;
  /** Shows a Dismiss button. */
  onDismiss?: () => void;
  dismissLabel?: string;
  className?: string;
  id?: string;
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

export function ErrorBanner({
  message,
  title,
  variant = 'error',
  onRetry,
  retryLabel = 'Try again',
  retryingLabel = 'Trying again…',
  retrying,
  onDismiss,
  dismissLabel = 'Dismiss',
  className,
  id,
}: ErrorBannerProps) {
  const [ownRetrying, setOwnRetrying] = useState(false);
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const isRetrying = retrying ?? ownRetrying;

  const handleRetry = () => {
    if (!onRetry || isRetrying) return;
    let outcome: unknown;
    try {
      outcome = onRetry();
    } catch {
      // The caller reports its own failure (usually by updating this banner's message).
      return;
    }
    if (!isPromiseLike(outcome)) return;
    setOwnRetrying(true);
    const settle = () => {
      if (mountedRef.current) setOwnRetrying(false);
    };
    Promise.resolve(outcome).then(settle, settle);
  };

  const variantClass = variant === 'warning' ? styles.warning : styles.error;
  const classes = [styles.banner, variantClass, className].filter(Boolean).join(' ');

  return (
    <div
      id={id}
      className={classes}
      role={variant === 'warning' ? 'status' : 'alert'}
      data-variant={variant}
    >
      <svg
        className={styles.icon}
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        <circle cx="12" cy="12" r="10" />
        <line x1="12" y1="8" x2="12" y2="12" />
        <line x1="12" y1="16" x2="12.01" y2="16" />
      </svg>
      <div className={styles.content}>
        {title ? <p className={styles.title}>{title}</p> : null}
        <div className={styles.message}>{message}</div>
      </div>
      {onRetry || onDismiss ? (
        <div className={styles.actions}>
          {onRetry ? (
            <button
              type="button"
              className={styles.retryButton}
              onClick={handleRetry}
              disabled={isRetrying}
              aria-busy={isRetrying || undefined}
            >
              {isRetrying ? retryingLabel : retryLabel}
            </button>
          ) : null}
          {onDismiss ? (
            <button
              type="button"
              className={styles.dismissButton}
              onClick={onDismiss}
              aria-label={dismissLabel}
              title={dismissLabel}
            >
              <span aria-hidden="true">×</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export default ErrorBanner;
