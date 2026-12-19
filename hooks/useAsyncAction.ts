'use client';

/**
 * useAsyncAction
 *
 * One shared way to run a user-triggered async action (save, delete, retry):
 * - tracks idle / pending / success / error, with a readable error message
 * - ignores a second run while one is still pending (double clicks, Enter + click)
 * - drops results that arrive after the component unmounted or the action was reset,
 *   so a slow request can't overwrite newer state
 */

import { useCallback, useEffect, useRef, useState } from 'react';

export const DEFAULT_ACTION_ERROR = 'Something went wrong. Please try again.';

/** Turns anything thrown into a message that is safe to show to the user. */
export function getErrorMessage(error: unknown, fallback = DEFAULT_ACTION_ERROR): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  if (typeof error === 'string' && error.trim()) return error;
  return fallback;
}

export type AsyncActionStatus = 'idle' | 'pending' | 'success' | 'error';

/**
 * What a call to `run` ended with.
 * - `busy`: another run was still pending, so nothing was done.
 * - `superseded`: the component unmounted or `reset` was called while it ran; state was left alone.
 */
export type AsyncActionResult<T> =
  | { status: 'success'; data: T }
  | { status: 'error'; error: string }
  | { status: 'busy' }
  | { status: 'superseded' };

export interface UseAsyncActionOptions<T> {
  onSuccess?: (data: T) => void;
  onError?: (message: string, error: unknown) => void;
  /** Shown when the thrown value carries no message of its own. */
  fallbackError?: string;
}

interface AsyncActionState<T> {
  status: AsyncActionStatus;
  data: T | undefined;
  error: string | null;
}

export interface UseAsyncActionReturn<Args extends unknown[], T> {
  run: (...args: Args) => Promise<AsyncActionResult<T>>;
  /** Back to idle; a run still in flight will no longer change state. */
  reset: () => void;
  /** Clears a shown error without touching a run in flight. */
  clearError: () => void;
  status: AsyncActionStatus;
  data: T | undefined;
  error: string | null;
  isPending: boolean;
}

export function useAsyncAction<Args extends unknown[], T>(
  action: (...args: Args) => Promise<T>,
  options: UseAsyncActionOptions<T> = {}
): UseAsyncActionReturn<Args, T> {
  const [state, setState] = useState<AsyncActionState<T>>({
    status: 'idle',
    data: undefined,
    error: null,
  });

  // Latest action and callbacks, so `run` can stay stable across renders.
  const actionRef = useRef(action);
  const optionsRef = useRef(options);
  useEffect(() => {
    actionRef.current = action;
    optionsRef.current = options;
  });

  const runIdRef = useRef(0);
  const pendingRef = useRef(false);
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      runIdRef.current += 1;
      pendingRef.current = false;
    };
  }, []);

  const run = useCallback(async (...args: Args): Promise<AsyncActionResult<T>> => {
    // A ref, not state: two clicks in the same tick must not both get through.
    if (pendingRef.current) return { status: 'busy' };
    pendingRef.current = true;
    const runId = ++runIdRef.current;
    const isCurrent = () => mountedRef.current && runId === runIdRef.current;

    setState(prev => ({ status: 'pending', data: prev.data, error: null }));

    try {
      const data = await actionRef.current(...args);
      if (!isCurrent()) return { status: 'superseded' };
      pendingRef.current = false;
      setState({ status: 'success', data, error: null });
      optionsRef.current.onSuccess?.(data);
      return { status: 'success', data };
    } catch (error) {
      if (!isCurrent()) return { status: 'superseded' };
      pendingRef.current = false;
      const message = getErrorMessage(error, optionsRef.current.fallbackError);
      setState(prev => ({ status: 'error', data: prev.data, error: message }));
      optionsRef.current.onError?.(message, error);
      return { status: 'error', error: message };
    }
  }, []);

  const reset = useCallback(() => {
    runIdRef.current += 1;
    pendingRef.current = false;
    setState({ status: 'idle', data: undefined, error: null });
  }, []);

  const clearError = useCallback(() => {
    setState(prev => (prev.status === 'error' ? { ...prev, status: 'idle', error: null } : prev));
  }, []);

  return {
    run,
    reset,
    clearError,
    status: state.status,
    data: state.data,
    error: state.error,
    isPending: state.status === 'pending',
  };
}

export default useAsyncAction;
