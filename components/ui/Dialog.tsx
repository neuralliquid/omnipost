'use client';

import React, { useEffect, useId, useRef } from 'react';
import styles from '@/styles/Dialog.module.css';

export interface DialogProps {
  readonly open: boolean;
  readonly title: string;
  /** Called for Escape and for a click on the backdrop. */
  readonly onClose: () => void;
  readonly children: React.ReactNode;
  /** Block dismissal (Escape / backdrop) while an action is in flight. */
  readonly dismissible?: boolean;
  /**
   * Render only the children, with `title` as the accessible name instead of a visible heading.
   * For self-styled surfaces such as the command palette.
   */
  readonly bare?: boolean;
}

/**
 * Modal dialog on the native <dialog> element: showModal() makes the rest of the page inert, traps
 * Tab, handles Escape and returns focus to whatever opened it, which hand-rolled overlay divs did
 * not. The first focusable control (put the safe choice first) receives focus on open.
 */
export function Dialog({
  open,
  title,
  onClose,
  children,
  dismissible = true,
  bare = false,
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const pressStartedOnBackdrop = useRef(false);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      // jsdom (and very old browsers) lack showModal; fall back to the plain open attribute.
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    } else if (!open && dialog.open) {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    }
  }, [open]);

  // Close the dialog if the component unmounts while it is open, so the page is not left inert.
  useEffect(() => {
    const dialog = ref.current;
    return () => {
      if (dialog?.open && typeof dialog.close === 'function') dialog.close();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className={bare ? styles.bare : styles.dialog}
      aria-labelledby={bare ? undefined : titleId}
      aria-label={bare ? title : undefined}
      onCancel={event => {
        // Escape. Always take over so React state stays the single source of truth for `open`.
        event.preventDefault();
        if (dismissible) onClose();
      }}
      onMouseDown={event => {
        // Remember where the press began: dragging a text selection out of the panel and letting go
        // on the backdrop is not a click on the backdrop.
        pressStartedOnBackdrop.current = event.target === event.currentTarget;
      }}
      onClick={event => {
        if (dismissible && pressStartedOnBackdrop.current && event.target === event.currentTarget) {
          onClose();
        }
        pressStartedOnBackdrop.current = false;
      }}
    >
      {bare ? (
        children
      ) : (
        <div className={styles.panel}>
          <h2 id={titleId} className={styles.title}>
            {title}
          </h2>
          {children}
        </div>
      )}
    </dialog>
  );
}

export interface ConfirmDialogProps {
  readonly open: boolean;
  readonly title: string;
  readonly description: React.ReactNode;
  readonly confirmLabel: string;
  readonly cancelLabel?: string;
  readonly destructive?: boolean;
  /** True while the confirmed action runs: disables both buttons so it cannot be submitted twice. */
  readonly pending?: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

/** Confirmation for an irreversible action. Cancel comes first so it takes the initial focus. */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  destructive = false,
  pending = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <Dialog open={open} title={title} onClose={onCancel} dismissible={!pending}>
      <p className={styles.description}>{description}</p>
      <div className={styles.actions}>
        <button type="button" className={styles.cancel} onClick={onCancel} disabled={pending}>
          {cancelLabel}
        </button>
        <button
          type="button"
          className={destructive ? styles.danger : styles.confirm}
          onClick={onConfirm}
          disabled={pending}
          aria-busy={pending}
        >
          {pending ? 'Working…' : confirmLabel}
        </button>
      </div>
    </Dialog>
  );
}

export default Dialog;
