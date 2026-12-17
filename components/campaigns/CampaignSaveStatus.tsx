'use client';

import type { CampaignSaveState } from '@/hooks/useCampaign';
import styles from '@/styles/Campaign.module.css';

interface CampaignSaveStatusProps {
  saveState: CampaignSaveState;
  saveError: string | null;
  lastSavedAt: Date | null;
  onRetry: () => void;
}

/**
 * Says whether campaign edits shown on screen are saved. Edits appear on screen before the
 * server has them, so a failed save must not look like a saved one.
 */
export function CampaignSaveStatus({
  saveState,
  saveError,
  lastSavedAt,
  onRetry,
}: Readonly<CampaignSaveStatusProps>) {
  if (saveState === 'failed') {
    return (
      <div className={styles.errorMessage} role="alert">
        <p>
          Your latest campaign changes are not saved{saveError ? ` (${saveError})` : ''}. They only
          exist on this screen until a save works.
        </p>
        <button type="button" onClick={onRetry}>
          Try saving again
        </button>
      </div>
    );
  }

  if (saveState === 'saving') {
    return (
      <p className={styles.saveStatus} role="status">
        Saving changes...
      </p>
    );
  }

  if (saveState === 'saved' && lastSavedAt) {
    return (
      <p className={styles.saveStatus} role="status">
        All changes saved at{' '}
        {lastSavedAt.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}.
      </p>
    );
  }

  return null;
}

export default CampaignSaveStatus;
