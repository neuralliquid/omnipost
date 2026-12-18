'use client';

import React, { useCallback, useRef, useState } from 'react';
import { ConfirmDialog } from './Dialog';

export interface ConfirmOptions {
  readonly title: string;
  readonly description: React.ReactNode;
  readonly confirmLabel?: string;
  readonly cancelLabel?: string;
  /** Style the confirm button as destructive (default true: most confirms guard a delete). */
  readonly destructive?: boolean;
}

/**
 * Drop-in replacement for window.confirm(): `if (await confirm({...})) doIt();`, with an
 * accessible dialog instead of the blocking native one. Render the returned `dialog` once in the
 * component. Name the thing being lost in `description`; "Are you sure?" tells the user nothing.
 */
export function useConfirm() {
  const [options, setOptions] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<((value: boolean) => void) | null>(null);

  const settle = useCallback((value: boolean) => {
    resolver.current?.(value);
    resolver.current = null;
    setOptions(null);
  }, []);

  const confirm = useCallback((next: ConfirmOptions) => {
    // A second request while one is open answers the first with "no" rather than leaking it.
    resolver.current?.(false);
    return new Promise<boolean>(resolve => {
      resolver.current = resolve;
      setOptions(next);
    });
  }, []);

  const dialog = (
    <ConfirmDialog
      open={options !== null}
      title={options?.title ?? ''}
      description={options?.description ?? ''}
      confirmLabel={options?.confirmLabel ?? 'Delete'}
      cancelLabel={options?.cancelLabel}
      destructive={options?.destructive ?? true}
      onConfirm={() => settle(true)}
      onCancel={() => settle(false)}
    />
  );

  return { confirm, dialog };
}
