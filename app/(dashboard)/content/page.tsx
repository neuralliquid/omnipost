/**
 * Content List Page
 * Displays created content with status badges and navigation to create/edit.
 */

'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/components/providers/AuthProvider';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useAnalytics } from '@/hooks/useAnalytics';
import {
  formatContentDate,
  fetchAllSchedulerJobs,
  getContentStatusLabel,
  findUnconfirmedContent,
  loadStoredContent,
  synchronizeContentStatuses,
  type ContentStatus,
  type SchedulerJobSnapshot,
  type StoredContent,
} from '@/lib/content/local-content';
import styles from '@/styles/ContentList.module.css';

// ── Constants ───────────────────────────────────────────────────────────────

// ── Helpers ─────────────────────────────────────────────────────────────────

function getBadgeClass(status: ContentStatus): string {
  switch (status) {
    case 'published':
      return styles.badgePublished;
    case 'failed':
      return styles.badgeFailed;
    case 'scheduled':
    case 'queued':
    case 'processing':
      return styles.badgeScheduled;
    default:
      return styles.badgeDraft;
  }
}

type StatusSync =
  | { state: 'checking' }
  | { state: 'checked'; checkedAt: Date; jobs: SchedulerJobSnapshot[] }
  | { state: 'failed'; message: string };

function formatCheckedTime(date: Date): string {
  return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

// ── Component ───────────────────────────────────────────────────────────────

export function ContentListPage() {
  const { isAuthenticated, isLoading, user } = useAuth();
  const ownerId = user?.id ?? null;
  const router = useRouter();
  const [items, setItems] = useState<StoredContent[]>([]);
  const [statusSync, setStatusSync] = useState<StatusSync>({ state: 'checking' });
  const [syncAttempt, setSyncAttempt] = useState(0);
  const { track, events } = useAnalytics();

  useEffect(() => {
    if (!isAuthenticated && !isLoading) {
      router.push('/login');
    }
  }, [isAuthenticated, isLoading, router]);

  useEffect(() => {
    if (isLoading) return;
    setItems(loadStoredContent(ownerId));
  }, [isLoading, ownerId]);

  useEffect(() => {
    if (!isAuthenticated) return;

    const controller = new AbortController();
    setStatusSync({ state: 'checking' });
    void fetchAllSchedulerJobs(controller.signal)
      .then(jobs => {
        if (controller.signal.aborted) return;
        setItems(previous => synchronizeContentStatuses(previous, jobs));
        setStatusSync({ state: 'checked', checkedAt: new Date(), jobs });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setStatusSync({
          state: 'failed',
          message: error instanceof Error ? error.message : 'Unable to load scheduler status',
        });
      });

    return () => {
      controller.abort();
    };
  }, [isAuthenticated, ownerId, syncAttempt]);

  const handleItemClick = useCallback(
    (item: StoredContent) => {
      track(events.FEATURE_USED, { featureName: 'content_view', context: item.id });
    },
    [track, events]
  );

  // Statuses come from this browser's record until the scheduler confirms them, so say
  // whether that check worked and when it last ran.
  function renderStatusSync() {
    if (statusSync.state === 'failed') {
      return (
        <div className={styles.syncBannerFailed} role="alert">
          <span>
            Could not check publishing status ({statusSync.message}). The statuses below may be out
            of date.
          </span>
          <button
            type="button"
            className={styles.syncButton}
            onClick={() => setSyncAttempt(attempt => attempt + 1)}
          >
            Check again
          </button>
        </div>
      );
    }
    if (statusSync.state === 'checking') {
      return (
        <div className={styles.syncBanner} role="status">
          <span>Checking publishing status...</span>
        </div>
      );
    }
    const unconfirmed = findUnconfirmedContent(items, statusSync.jobs).length;
    if (unconfirmed > 0) {
      return (
        <div className={styles.syncBannerFailed} role="status">
          <span>
            Publishing status checked at {formatCheckedTime(statusSync.checkedAt)}, but the
            scheduler has no record of {unconfirmed === 1 ? 'one item' : `${unconfirmed} items`}{' '}
            below, so {unconfirmed === 1 ? 'its status is' : 'their statuses are'} only what this
            browser last saw.
          </span>
          <button
            type="button"
            className={styles.syncButton}
            onClick={() => setSyncAttempt(attempt => attempt + 1)}
          >
            Check again
          </button>
        </div>
      );
    }
    return (
      <div className={styles.syncBanner} role="status">
        <span>Publishing status checked at {formatCheckedTime(statusSync.checkedAt)}.</span>
        <button
          type="button"
          className={styles.syncButton}
          onClick={() => setSyncAttempt(attempt => attempt + 1)}
        >
          Refresh
        </button>
      </div>
    );
  }

  if (isLoading) return <LoadingSpinner size="lg" label="Loading..." />;
  if (!isAuthenticated) return null;

  // ── Empty state ─────────────────────────────────────────────────────────

  if (items.length === 0) {
    return (
      <div className={styles.page}>
        <div className={styles.pageHeader}>
          <h1 className={styles.pageTitle}>Content</h1>
        </div>

        <div className={styles.emptyState}>
          <div className={styles.emptyIcon} aria-hidden="true">
            &#9998;
          </div>
          <h2 className={styles.emptyTitle}>No content yet</h2>
          <p className={styles.emptyDescription}>
            Create your first piece of content and publish it across multiple platforms in minutes.
          </p>
          <Link href="/content/new" className={styles.createButton}>
            + Create New Content
          </Link>
        </div>
      </div>
    );
  }

  // ── List view ───────────────────────────────────────────────────────────

  return (
    <div className={styles.page}>
      <div className={styles.pageHeader}>
        <h1 className={styles.pageTitle}>Content</h1>
        <Link href="/content/new" className={styles.createButton}>
          + Create New
        </Link>
      </div>

      {items.some(item => item.schedulerJobIds?.length) ? renderStatusSync() : null}

      <div className={styles.contentList}>
        {items.map(item => {
          const enabledPlatforms = item.platforms.filter(p => p.enabled);
          return (
            <Link
              key={item.id}
              href={`/content/${item.id}`}
              className={styles.contentItem}
              aria-label={`View details for ${item.title || 'untitled content'}`}
              onClick={() => handleItemClick(item)}
            >
              <div className={styles.contentItemInfo}>
                <h3 className={styles.contentItemTitle}>{item.title || 'Untitled'}</h3>
                <div className={styles.contentItemMeta}>
                  <span>{formatContentDate(item.createdAt)}</span>
                  {item.body && <span>{item.body.length} chars</span>}
                </div>
              </div>
              <div className={styles.contentItemRight}>
                {enabledPlatforms.length > 0 && (
                  <span className={styles.platformCount}>
                    {enabledPlatforms.length} platform{enabledPlatforms.length !== 1 ? 's' : ''}
                  </span>
                )}
                <span className={getBadgeClass(item.status)}>
                  {getContentStatusLabel(item.status, item.schedulerJobIds)}
                </span>
                <span className={styles.viewDetails} aria-hidden="true">
                  View details →
                </span>
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}

export default ContentListPage;
