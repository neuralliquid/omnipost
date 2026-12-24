'use client';

import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from 'react';
import styles from '@/styles/Toast.module.css';

type ToastType = 'success' | 'error' | 'warning' | 'info';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface Toast {
  id: string;
  message: string;
  type: ToastType;
  duration?: number;
  action?: ToastAction;
}

export interface ToastContextValue {
  toasts: Toast[];
  addToast: (message: string, type?: ToastType, duration?: number, action?: ToastAction) => void;
  removeToast: (id: string) => void;
  success: (message: string, duration?: number, action?: ToastAction) => void;
  error: (message: string, duration?: number, action?: ToastAction) => void;
  warning: (message: string, duration?: number, action?: ToastAction) => void;
  info: (message: string, duration?: number, action?: ToastAction) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

let toastCounter = 0;
const generateId = () => `toast_${Date.now()}_${++toastCounter}`;

const icons: Record<ToastType, JSX.Element> = {
  success: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
      <path d="M22 4L12 14.01l-3-3" />
    </svg>
  ),
  error: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <line x1="15" y1="9" x2="9" y2="15" />
      <line x1="9" y1="9" x2="15" y2="15" />
    </svg>
  ),
  warning: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  ),
  info: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <line x1="12" y1="16" x2="12" y2="12" />
      <line x1="12" y1="8" x2="12.01" y2="8" />
    </svg>
  ),
};

interface ToastItemProps {
  toast: Toast;
  onRemove: (id: string) => void;
}

/** Errors stay until dismissed: they usually need a decision and must not vanish unread. */
const STICKY = 0;
const DEFAULT_DURATION = 5000;
const ACTION_DURATION = 10000;

const defaultDuration = (type: ToastType, hasAction: boolean): number => {
  if (type === 'error') return STICKY;
  return hasAction ? ACTION_DURATION : DEFAULT_DURATION;
};

const ToastItem: React.FC<ToastItemProps> = ({ toast, onRemove }) => {
  const duration = toast.duration ?? defaultDuration(toast.type, Boolean(toast.action));
  // Hover and focus are tracked separately: leaving with the pointer must not resume a countdown
  // while a button inside is still focused, and blurring must not resume while still hovered.
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = hovered || focused;
  const remaining = useRef(duration);
  const startedAt = useRef(0);

  // Hover or focus pauses the countdown (WCAG 2.2.1): a keyboard user tabbing to an action must
  // not lose it mid-reach. The remaining time carries over rather than restarting.
  useEffect(() => {
    if (duration === STICKY || paused) return;
    startedAt.current = Date.now();
    const timer = setTimeout(() => onRemove(toast.id), remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current = Math.max(0, remaining.current - (Date.now() - startedAt.current));
    };
  }, [toast.id, duration, paused, onRemove]);

  return (
    <div
      className={`${styles.toast} ${styles[toast.type]}`}
      role={toast.type === 'error' ? 'alert' : 'status'}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={event => {
        // Focus moving between buttons inside the toast is still focus within it.
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      }}
    >
      <div className={styles.toastContent}>
        <span className={styles.icon}>{icons[toast.type]}</span>
        <p className={styles.message}>{toast.message}</p>
        {toast.action && (
          <button
            type="button"
            className={styles.actionButton}
            onClick={() => {
              toast.action?.onClick();
              onRemove(toast.id);
            }}
          >
            {toast.action.label}
          </button>
        )}
        <button
          type="button"
          className={styles.closeButton}
          onClick={() => onRemove(toast.id)}
          aria-label="Dismiss notification"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>
      {duration !== STICKY && (
        <div
          className={styles.progressBar}
          style={{
            animationDuration: `${duration}ms`,
            animationPlayState: paused ? 'paused' : 'running',
          }}
        />
      )}
    </div>
  );
};

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const removeToast = useCallback((id: string) => {
    setToasts(prev => prev.filter(toast => toast.id !== id));
  }, []);

  const addToast = useCallback(
    (message: string, type: ToastType = 'info', duration?: number, action?: ToastAction) => {
      const id = generateId();
      setToasts(prev => [...prev, { id, message, type, duration, action }]);
    },
    []
  );

  const success = useCallback(
    (message: string, duration?: number, action?: ToastAction) => {
      addToast(message, 'success', duration, action);
    },
    [addToast]
  );

  const error = useCallback(
    (message: string, duration?: number, action?: ToastAction) => {
      addToast(message, 'error', duration, action);
    },
    [addToast]
  );

  const warning = useCallback(
    (message: string, duration?: number, action?: ToastAction) => {
      addToast(message, 'warning', duration, action);
    },
    [addToast]
  );

  const info = useCallback(
    (message: string, duration?: number, action?: ToastAction) => {
      addToast(message, 'info', duration, action);
    },
    [addToast]
  );

  const value = useMemo(
    () => ({
      toasts,
      addToast,
      removeToast,
      success,
      error,
      warning,
      info,
    }),
    [toasts, addToast, removeToast, success, error, warning, info]
  );

  // When sticky errors fill the scroll area a new toast lands below the fold, and its timer is
  // already running. Keep the newest one in view.
  const containerRef = useRef<HTMLElement>(null);
  const toastCount = toasts.length;
  useEffect(() => {
    const el = containerRef.current;
    if (el && toastCount > 0) el.scrollTop = el.scrollHeight;
  }, [toastCount]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <section ref={containerRef} className={styles.container} aria-label="Notifications">
        {toasts.map(toast => (
          <ToastItem key={toast.id} toast={toast} onRemove={removeToast} />
        ))}
      </section>
    </ToastContext.Provider>
  );
};

export const useToast = (): ToastContextValue => {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return context;
};

export default ToastProvider;
