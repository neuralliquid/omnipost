'use client';

import Link from 'next/link';
import { useId, useRef } from 'react';
import { useAiAssist, useAiAvailability, type AiAssistInput } from '@/hooks/useAiAssist';
import { setupStepHref } from '@/lib/setup/steps';
import styles from '@/styles/AiAssist.module.css';

interface AiAssistProps {
  /** What to ask for. */
  readonly operation: AiAssistInput['operation'];
  /** The member's text the suggestion is based on. The button is disabled while it is empty. */
  readonly text: string;
  readonly label: string;
  readonly platform?: string;
  readonly characterLimit?: number;
  /** Called with the suggestion only when the member accepts it. */
  readonly onAccept: (suggestion: string) => void;
  /** Why the button is disabled when there is no text yet. */
  readonly emptyHint?: string;
}

/**
 * One "ask the AI" control. It never changes content by itself: the suggestion appears next to the
 * member's text and is applied only when they choose "Use this".
 */
export function AiAssist({
  operation,
  text,
  label,
  platform,
  characterLimit,
  onAccept,
  emptyHint = 'Write something first',
}: AiAssistProps) {
  const availability = useAiAvailability();
  const { run, clear, isLoading, error, result } = useAiAssist();
  const statusId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const hasText = text.trim().length > 0;

  // Both answers remove the button that was pressed, so hand focus back to the one that asked.
  const closeSuggestion = () => {
    clear();
    triggerRef.current?.focus();
  };

  if (availability === 'unavailable') {
    return (
      <p className={styles.setup}>
        <span className={styles.sparkle} aria-hidden="true">
          ✦
        </span>{' '}
        AI suggestions are not set up yet.{' '}
        <Link href={setupStepHref('ai-import')}>See what is needed</Link>
      </p>
    );
  }

  return (
    <div className={styles.wrap}>
      <button
        ref={triggerRef}
        type="button"
        className={styles.button}
        disabled={availability === 'checking' || isLoading || !hasText}
        aria-describedby={statusId}
        title={hasText ? undefined : emptyHint}
        onClick={() => void run({ operation, text, platform, characterLimit })}
      >
        <span className={styles.sparkle} aria-hidden="true">
          ✦
        </span>{' '}
        {isLoading ? 'Thinking…' : label}
      </button>

      <div id={statusId} aria-live="polite">
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        {result && (
          <div className={styles.suggestion}>
            <p className={styles.suggestionLabel}>AI suggestion. Review it before you use it.</p>
            <p className={styles.suggestionText}>{result.suggestion}</p>
            <div className={styles.actions}>
              <button
                type="button"
                className={styles.accept}
                onClick={() => {
                  onAccept(result.suggestion);
                  closeSuggestion();
                }}
              >
                Use this
              </button>
              <button type="button" className={styles.dismiss} onClick={closeSuggestion}>
                Dismiss
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default AiAssist;
