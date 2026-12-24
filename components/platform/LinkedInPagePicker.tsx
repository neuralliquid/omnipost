/**
 * Chooses which LinkedIn company Page posts go to, on the LinkedIn Page card.
 * The list is read from LinkedIn when it is opened, so it shows only Pages the
 * person may post as now.
 */

'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import { apiClient, type ApiError } from '@/lib/api-client';
import styles from '@/styles/PlatformSettings.module.css';

interface LinkedInPageOption {
  id: string;
  name: string;
}

interface PagesResponse {
  pages: LinkedInPageOption[];
  selectedId: string | null;
}

export interface LinkedInPagePickerProps {
  /** Signed in at LinkedIn with no Page chosen yet, so the choice opens by itself. */
  readonly needsPage: boolean;
  /** Runs after a Page is saved, with its name. */
  readonly onSelected: (pageName: string) => void;
}

const LOAD_ERROR = 'Your LinkedIn Pages could not be loaded. Please try again.';
const SAVE_ERROR = 'That Page could not be saved. Please try again.';

function messageOf(error: unknown, fallback: string): string {
  const { message, status } = error as Partial<ApiError>;
  return message && status && status < 500 ? message : fallback;
}

export function LinkedInPagePicker({ needsPage, onSelected }: LinkedInPagePickerProps) {
  const id = useId();
  const [open, setOpen] = useState(needsPage);
  const [pages, setPages] = useState<LinkedInPageOption[] | null>(null);
  const [selectedId, setSelectedId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    setPages(null);
    try {
      const response = await apiClient.get<PagesResponse>('/api/platforms/linkedin-page/pages');
      setPages(response.pages);
      setSelectedId(response.selectedId ?? '');
    } catch (caught) {
      setError(messageOf(caught, LOAD_ERROR));
    }
  }, []);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const save = async () => {
    setError('');
    setSaving(true);
    try {
      const response = await apiClient.put<{ page: LinkedInPageOption }>(
        '/api/platforms/linkedin-page/pages',
        { pageId: selectedId }
      );
      setOpen(false);
      onSelected(response.page.name);
    } catch (caught) {
      setError(messageOf(caught, SAVE_ERROR));
    } finally {
      setSaving(false);
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        className={`${styles.connectButton} ${styles.connectButtonSecondary}`}
        onClick={() => setOpen(true)}
      >
        Change Page
      </button>
    );
  }

  return (
    <div className={styles.pagePicker}>
      {error ? (
        <>
          <p role="alert">{error}</p>
          {pages === null ? (
            <button
              type="button"
              className={`${styles.connectButton} ${styles.connectButtonSecondary}`}
              onClick={() => void load()}
            >
              Try again
            </button>
          ) : null}
        </>
      ) : null}
      {pages === null && !error ? <p role="status">Loading your LinkedIn Pages…</p> : null}
      {pages?.length === 0 ? <p>LinkedIn found no Page you can post as.</p> : null}
      {pages && pages.length > 0 ? (
        <>
          <label htmlFor={id}>Post as this Page</label>
          <select
            id={id}
            value={selectedId}
            disabled={saving}
            aria-describedby={needsPage ? undefined : `${id}-note`}
            onChange={event => setSelectedId(event.target.value)}
          >
            <option value="" disabled>
              Choose a Page
            </option>
            {pages.map(page => (
              <option key={page.id} value={page.id}>
                {page.name}
              </option>
            ))}
          </select>
          {needsPage ? null : (
            <p id={`${id}-note`}>
              Posts already scheduled to another Page won’t go out. Schedule them again after you
              change it.
            </p>
          )}
          <button
            type="button"
            className={`${styles.connectButton} ${styles.connectButtonPrimary}`}
            disabled={!selectedId || saving}
            onClick={() => void save()}
          >
            {saving ? 'Saving…' : 'Use this Page'}
          </button>
        </>
      ) : null}
      {needsPage ? null : (
        <button
          type="button"
          className={`${styles.connectButton} ${styles.connectButtonSecondary}`}
          onClick={() => setOpen(false)}
        >
          Cancel
        </button>
      )}
    </div>
  );
}

export default LinkedInPagePicker;
