'use client';

/**
 * ConfirmDialog
 *
 * Replaces window.confirm for actions that need a second look, like deleting.
 * The action runs from the dialog: while it runs the dialog stays open and can't be dismissed,
 * and if it fails the error shows inside the dialog so the user can try again or cancel.
 * Focus starts on Cancel, so pressing Enter right away never confirms by accident.
 */

import React, { useEffect, useRef } from 'react';
import { Dialog } from './Dialog';
import { ErrorBanner } from './ErrorBanner';
import { useAsyncAction } from '@/hooks/useAsyncAction';
import styles from '@/styles/Dialog.module.css';

export interface ConfirmDialogProps {
  open: boolean;
  title: React.ReactNode;
  description?: React.ReactNode;
  /** Extra content under the description. */
  children?: React.ReactNode;
  confirmLabel?: string;
  pendingLabel?: string;
  cancelLabel?: string;
  /** `danger` styles the confirm button for destructive actions. */
  tone?: 'default' | 'danger';
  /**
   * The action. If it throws or rejects, its message is shown and the dialog stays open.
   * When it succeeds, `onClose` is called.
   */
  onConfirm: () => unknown;
  /** Called on Cancel, Escape, a backdrop click, and after `onConfirm` succeeds. */
  onClose: () => void;
  /** Used when the failure carries no message of its own. */
  fallbackError?: string;
}

export function ConfirmDialog({
  open,
  title,
  description,
  children,
  confirmLabel = 'Confirm',
  pendingLabel = 'Working…',
  cancelLabel = 'Cancel',
  tone = 'default',
  onConfirm,
  onClose,
  fallbackError,
}: ConfirmDialogProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const runConfirm = async () => {
    await onConfirm();
  };
  const { run, reset, clearError, isPending, error } = useAsyncAction(runConfirm, {
    fallbackError,
  });

  // Start clean the next time it opens.
  useEffect(() => {
    if (!open) reset();
  }, [open, reset]);

  const handleConfirm = async () => {
    const result = await run();
    if (result.status === 'success') onClose();
  };

  const handleCancel = () => {
    if (!isPending) onClose();
  };

  const footer = (
    <>
      <button
        ref={cancelRef}
        type="button"
        className={styles.secondaryButton}
        onClick={handleCancel}
        aria-disabled={isPending || undefined}
      >
        {cancelLabel}
      </button>
      <button
        type="button"
        className={tone === 'danger' ? styles.dangerButton : styles.primaryButton}
        onClick={() => void handleConfirm()}
        aria-disabled={isPending || undefined}
        aria-busy={isPending || undefined}
      >
        {isPending ? pendingLabel : confirmLabel}
      </button>
    </>
  );

  return (
    <Dialog
      open={open}
      onClose={handleCancel}
      title={title}
      description={description}
      size="sm"
      role="alertdialog"
      dismissible={!isPending}
      initialFocusRef={cancelRef}
      showCloseButton={false}
      footer={footer}
    >
      {error || children ? (
        <>
          {error ? <ErrorBanner message={error} onDismiss={clearError} /> : null}
          {children}
        </>
      ) : null}
    </Dialog>
  );
}

export default ConfirmDialog;
