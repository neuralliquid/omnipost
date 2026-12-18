'use client';

import { useEffect } from 'react';

export const UNSAVED_CHANGES_MESSAGE =
  'You have unsaved changes. Leave this page and lose them? Use Save Draft to keep them.';

/**
 * Warns before unsaved work is lost: on reload or closing the tab (the browser's own prompt),
 * and on clicks on links inside the app, which never fire beforeunload. Browser Back cannot be
 * stopped in the App Router, so pages that use this also keep their work in the tab and
 * restore it on return (see lib/content/work-in-progress.ts).
 */
export function useUnsavedChangesGuard(active: boolean, message = UNSAVED_CHANGES_MESSAGE): void {
  useEffect(() => {
    if (!active || typeof window === 'undefined') return;

    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // Some browsers still need returnValue set to show their prompt.
      event.returnValue = '';
    };

    const onClick = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      const target = event.target instanceof Element ? event.target : null;
      const anchor = target?.closest('a[href]');
      if (!(anchor instanceof HTMLAnchorElement)) return;
      if ((anchor.target && anchor.target !== '_self') || anchor.hasAttribute('download')) return;

      const url = new URL(anchor.href, window.location.href);
      // Leaving the site goes through beforeunload; links to this same page lose nothing.
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) {
        return;
      }

      if (!window.confirm(message)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    window.addEventListener('beforeunload', onBeforeUnload);
    // Capture phase, so this runs before client-side navigation handlers on the link.
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [active, message]);
}
