/**
 * Unsaved work on Create Content, kept in this tab's sessionStorage while the user types.
 * The App Router cannot ask before browser Back leaves the page, so instead nothing is lost
 * when it does: coming back to Create Content in the same tab restores the work, including
 * the content id and the jobs already queued, so a retry still never queues a post twice.
 */

import type { ContentSubmission } from './submission';

export const WORK_IN_PROGRESS_KEY = 'omnipost_content_new_wip';

export interface WorkInProgressPlatform {
  slug: string;
  enabled: boolean;
  hashtags: string;
}

export interface WorkInProgress {
  /** The account that wrote it. Another account in the same tab never gets it back. */
  ownerId: string;
  contentId: string;
  title: string;
  body: string;
  summary: string;
  platforms: WorkInProgressPlatform[];
  scheduleMode: 'now' | 'schedule';
  scheduledTime: string;
  currentStep: number;
  submission: ContentSubmission | null;
  savedAt: string;
}

function sessionStore(): Storage | null {
  try {
    return globalThis.window === undefined ? null : globalThis.window.sessionStorage;
  } catch {
    return null;
  }
}

/** Returns false when the browser would not keep it (blocked storage, quota). */
export function saveWorkInProgress(work: WorkInProgress): boolean {
  if (!work.ownerId) return false;
  try {
    const storage = sessionStore();
    if (!storage) return false;
    storage.setItem(WORK_IN_PROGRESS_KEY, JSON.stringify(work));
    return true;
  } catch {
    return false;
  }
}

export function clearWorkInProgress(): void {
  try {
    sessionStore()?.removeItem(WORK_IN_PROGRESS_KEY);
  } catch {
    // Nothing to clear when storage is blocked.
  }
}

function isSubmission(value: unknown): value is ContentSubmission {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as ContentSubmission).contentId === 'string' &&
    typeof (value as ContentSubmission).jobIds === 'object' &&
    (value as ContentSubmission).jobIds !== null
  );
}

/**
 * The work this account left on Create Content in this tab, or null. Work that another
 * account left is removed and never returned.
 */
export function loadWorkInProgress(ownerId: string | null): WorkInProgress | null {
  const storage = sessionStore();
  if (!storage || !ownerId) return null;
  try {
    const raw = storage.getItem(WORK_IN_PROGRESS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<WorkInProgress>;
    if (parsed.ownerId !== ownerId) {
      storage.removeItem(WORK_IN_PROGRESS_KEY);
      return null;
    }
    if (typeof parsed.contentId !== 'string' || !parsed.contentId) return null;
    const text = (value: unknown) => (typeof value === 'string' ? value : '');
    return {
      ownerId,
      contentId: parsed.contentId,
      title: text(parsed.title),
      body: text(parsed.body),
      summary: text(parsed.summary),
      platforms: Array.isArray(parsed.platforms)
        ? parsed.platforms.filter(
            (p): p is WorkInProgressPlatform =>
              typeof p === 'object' && p !== null && typeof p.slug === 'string'
          )
        : [],
      scheduleMode: parsed.scheduleMode === 'schedule' ? 'schedule' : 'now',
      scheduledTime: text(parsed.scheduledTime),
      currentStep:
        typeof parsed.currentStep === 'number' && parsed.currentStep >= 0 && parsed.currentStep <= 2
          ? parsed.currentStep
          : 0,
      submission: isSubmission(parsed.submission) ? parsed.submission : null,
      savedAt: text(parsed.savedAt),
    };
  } catch {
    return null;
  }
}
