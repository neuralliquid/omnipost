'use client';

/**
 * Dialog
 *
 * The shared modal for Omnipost. Built on the native <dialog> element opened with showModal(),
 * so the rest of the page is inert while it is open. It also:
 * - names itself from `title` (and `description`, when given) for screen readers
 * - moves focus in on open and gives it back to whatever opened it on close
 * - closes on Escape, a click on the backdrop and the close button, unless `dismissible` is false
 *   (for example while a save is running)
 * - keeps the page behind it from scrolling
 *
 * Where showModal() is missing (older browsers, jsdom in tests) it falls back to an open
 * dialog with its own Escape handling and focus trap.
 */

import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import styles from '@/styles/Dialog.module.css';

export type DialogSize = 'sm' | 'md' | 'lg';

export interface DialogProps {
  open: boolean;
  /** Called when the user asks to close: Escape, backdrop click or the close button. */
  onClose: () => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  children?: React.ReactNode;
  /** Actions row. A submit button here can reach a form in `children` with its `form` attribute. */
  footer?: React.ReactNode;
  size?: DialogSize;
  /** When false, Escape, backdrop clicks and the close button do nothing. Defaults to true. */
  dismissible?: boolean;
  /** Element to focus when the dialog opens. Defaults to the first field or button in the body. */
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  showCloseButton?: boolean;
  closeLabel?: string;
  /** Use `alertdialog` for a confirmation that interrupts the user. */
  role?: 'dialog' | 'alertdialog';
  className?: string;
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function focusableIn(root: Element | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    element => !element.closest('[inert]') && element.getAttribute('aria-hidden') !== 'true'
  );
}

// useLayoutEffect warns during server rendering; the dialog only does work in the browser.
const useBrowserLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

export function Dialog(props: DialogProps) {
  if (!props.open) return null;
  return <DialogSurface {...props} />;
}

function DialogSurface({
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
  dismissible = true,
  initialFocusRef,
  showCloseButton = true,
  closeLabel = 'Close',
  role = 'dialog',
  className,
}: Omit<DialogProps, 'open'>) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  // True when the browser opened a real modal (showModal), false in the fallback.
  const nativeModalRef = useRef(false);
  const mouseDownOnBackdropRef = useRef(false);
  // The fallback has no native ::backdrop, so it renders its own to catch outside clicks.
  const [isFallback, setIsFallback] = useState(false);

  const onCloseRef = useRef(onClose);
  const dismissibleRef = useRef(dismissible);
  const initialFocusRefRef = useRef(initialFocusRef);
  useEffect(() => {
    onCloseRef.current = onClose;
    dismissibleRef.current = dismissible;
    initialFocusRefRef.current = initialFocusRef;
  });

  const requestClose = useCallback(() => {
    if (dismissibleRef.current) onCloseRef.current();
  }, []);

  useBrowserLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;

    const returnFocusTo =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    nativeModalRef.current = false;
    if (typeof dialog.showModal === 'function') {
      try {
        if (!dialog.open) dialog.showModal();
        nativeModalRef.current = true;
      } catch {
        dialog.setAttribute('open', '');
      }
    } else {
      dialog.setAttribute('open', '');
    }
    dialog.dataset.modal = nativeModalRef.current ? 'native' : 'fallback';
    setIsFallback(!nativeModalRef.current);

    const focusTarget =
      initialFocusRefRef.current?.current ??
      dialog.querySelector<HTMLElement>('[data-autofocus]') ??
      focusableIn(dialog.querySelector('[data-dialog-body]'))[0] ??
      focusableIn(dialog.querySelector('[data-dialog-footer]'))[0] ??
      dialog;
    focusTarget.focus();

    const { body } = document;
    const previousOverflow = body.style.overflow;
    body.style.overflow = 'hidden';

    // Escape in a real modal arrives as a cancel event; keep closing in our hands.
    const handleCancel = (event: Event) => {
      event.preventDefault();
      requestClose();
    };
    // Some browsers close on a repeated Escape without a cancel event.
    const handleNativeClose = () => {
      // A close event queued by an earlier cleanup (React StrictMode runs this effect twice)
      // can arrive after the dialog was opened again. It's stale, so ignore it.
      if (dialog.open) return;
      if (dismissibleRef.current) {
        onCloseRef.current();
      } else if (nativeModalRef.current && !dialog.open) {
        try {
          dialog.showModal();
        } catch {
          dialog.setAttribute('open', '');
        }
      }
    };
    dialog.addEventListener('cancel', handleCancel);
    dialog.addEventListener('close', handleNativeClose);

    return () => {
      dialog.removeEventListener('cancel', handleCancel);
      dialog.removeEventListener('close', handleNativeClose);
      body.style.overflow = previousOverflow;
      if (nativeModalRef.current && dialog.open) {
        try {
          dialog.close();
        } catch {
          dialog.removeAttribute('open');
        }
      } else {
        dialog.removeAttribute('open');
      }
      if (returnFocusTo && returnFocusTo.isConnected) {
        returnFocusTo.focus();
      }
    };
  }, [requestClose]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDialogElement>) => {
    if (event.key === 'Escape') {
      // Keep page-level Escape shortcuts from also firing.
      event.stopPropagation();
      if (!nativeModalRef.current) {
        event.preventDefault();
        requestClose();
      }
      return;
    }

    if (event.key !== 'Tab' || nativeModalRef.current) return;

    // Fallback focus trap: the native modal already keeps focus inside.
    const dialog = event.currentTarget;
    const items = focusableIn(dialog);
    if (items.length === 0) {
      event.preventDefault();
      dialog.focus();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === dialog)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const handleMouseDown = (event: React.MouseEvent<HTMLDialogElement>) => {
    mouseDownOnBackdropRef.current = event.target === event.currentTarget;
  };

  const handleClick = (event: React.MouseEvent<HTMLDialogElement>) => {
    // Clicks inside the dialog are its own; don't let them reach a card or row behind it.
    event.stopPropagation();
    const startedOnBackdrop = mouseDownOnBackdropRef.current;
    mouseDownOnBackdropRef.current = false;
    // Only a click that starts and ends on the backdrop closes, so selecting text that
    // ends outside the panel doesn't.
    if (startedOnBackdrop && event.target === event.currentTarget) {
      requestClose();
    }
  };

  const handleFallbackBackdropMouseDown = () => {
    mouseDownOnBackdropRef.current = true;
  };

  const handleFallbackBackdropClick = (event: React.MouseEvent<HTMLDivElement>) => {
    event.stopPropagation();
    const startedOnBackdrop = mouseDownOnBackdropRef.current;
    mouseDownOnBackdropRef.current = false;
    if (startedOnBackdrop) requestClose();
  };

  const classes = [styles.dialog, styles[size], className].filter(Boolean).join(' ');

  // The dialog element itself is the backdrop hit area; keyboard users close with Escape.
  return (
    <>
      {isFallback ? (
        <div
          className={styles.fallbackBackdrop}
          data-dialog-backdrop=""
          aria-hidden="true"
          onMouseDown={handleFallbackBackdropMouseDown}
          onClick={handleFallbackBackdropClick}
        />
      ) : null}
      <dialog
        ref={dialogRef}
        className={classes}
        role={role === 'alertdialog' ? 'alertdialog' : undefined}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        onMouseDown={handleMouseDown}
        onClick={handleClick}
      >
        <div className={styles.panel}>
          <div className={styles.header}>
            <div className={styles.headings}>
              <h2 id={titleId} className={styles.title}>
                {title}
              </h2>
              {description ? (
                <div id={descriptionId} className={styles.description}>
                  {description}
                </div>
              ) : null}
            </div>
            {showCloseButton ? (
              <button
                type="button"
                className={styles.closeButton}
                onClick={requestClose}
                aria-label={closeLabel}
                title={closeLabel}
                disabled={!dismissible}
              >
                <span aria-hidden="true">×</span>
              </button>
            ) : null}
          </div>
          {children ? (
            <div className={styles.body} data-dialog-body="">
              {children}
            </div>
          ) : null}
          {footer ? (
            <div className={styles.footer} data-dialog-footer="">
              {footer}
            </div>
          ) : null}
        </div>
      </dialog>
    </>
  );
}

export default Dialog;
