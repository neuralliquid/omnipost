/**
 * Campaign post review: edit each platform post, attach media, then approve and
 * schedule it. Approval and scheduling go through the server, which checks that
 * the post being queued is exactly the approved, saved version.
 */

'use client';

import { useState } from 'react';
import { Button } from '@/components/ui';
import { MediaUploader } from '@/components/media/MediaUploader';
import { PendingNotice } from '@/components/setup/PendingNotice';
import type { SetupFeature } from '@/lib/setup/steps';
import type { Campaign, CampaignContent, PlatformAdaptation } from '@/types/campaign';
import styles from '@/styles/Campaign.module.css';

const PLATFORM_LIMITS: Record<string, number> = {
  twitter: 280,
  linkedin: 3000,
  facebook: 63206,
  instagram: 2200,
  tiktok: 2200,
};

const MEDIA_REQUIRED = new Set(['instagram', 'tiktok']);

const SETUP_FEATURE_BY_PLATFORM: Record<string, SetupFeature> = {
  linkedin: 'linkedin',
  facebook: 'facebook',
  instagram: 'instagram',
  tiktok: 'tiktok',
};

/** How long to wait for the page's background save to reach the server. */
const SYNC_RETRY_DELAYS_MS = [0, 750, 1500, 3000, 5000];

interface CampaignEnvelope {
  campaign: Campaign;
  version: number;
  contentHashes: Record<string, string>;
}

interface ApiErrorBody {
  message?: string;
}

export interface CampaignPostReviewProps {
  readonly campaign: Campaign;
  readonly onUpdateAdaptation: (
    contentId: string,
    platformId: string,
    updates: Partial<PlatformAdaptation>
  ) => void;
}

function toLocalInputValue(iso: string | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const offsetMs = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offsetMs).toISOString().slice(0, 16);
}

function fromLocalInputValue(value: string): string | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function sameList(left: readonly string[] | undefined, right: readonly string[] | undefined) {
  const a = left ?? [];
  const b = right ?? [];
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function sameAdaptation(local: PlatformAdaptation, saved: PlatformAdaptation | undefined) {
  return (
    saved !== undefined &&
    saved.content === local.content &&
    sameList(saved.mediaUrls, local.mediaUrls) &&
    sameList(saved.hashtags, local.hashtags)
  );
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => null)) as (T & ApiErrorBody) | null;
  if (!response.ok || !payload) {
    throw new Error(payload?.message ?? `Request failed (${response.status})`);
  }
  return payload;
}

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Reads the saved campaign until it matches what is on screen, so the approval
 * covers the text the person is looking at.
 */
async function loadSavedVersion(
  campaignId: string,
  content: CampaignContent,
  adaptation: PlatformAdaptation
): Promise<CampaignEnvelope> {
  for (const delay of SYNC_RETRY_DELAYS_MS) {
    if (delay > 0) await wait(delay);
    const response = await fetch(`/api/campaigns/${encodeURIComponent(campaignId)}`, {
      cache: 'no-store',
    });
    if (!response.ok) continue;
    const envelope = (await response.json()) as CampaignEnvelope;
    const savedItem = envelope.campaign.contentItems.find(item => item.id === content.id);
    const savedAdaptation = savedItem?.adaptations.find(
      item => item.variantId === adaptation.variantId
    );
    if (sameAdaptation(adaptation, savedAdaptation) && envelope.contentHashes[content.id]) {
      return envelope;
    }
  }
  throw new Error('Your latest edits are still saving. Wait a moment and try again.');
}

function adaptationWarnings(adaptation: PlatformAdaptation): string[] {
  const warnings: string[] = [];
  const limit = PLATFORM_LIMITS[adaptation.platformId];
  if (limit && adaptation.content.length > limit) {
    warnings.push(`${adaptation.content.length} of ${limit} characters, too long to publish.`);
  }
  if (MEDIA_REQUIRED.has(adaptation.platformId) && !adaptation.mediaUrls?.length) {
    warnings.push(`${adaptation.platformName} needs an image or video before it can be scheduled.`);
  }
  if (adaptation.content.includes('{{tracked_link}}')) {
    warnings.push('Replace {{tracked_link}} with the tracked link for this platform.');
  }
  return warnings;
}

function AdaptationRow({
  campaign,
  content,
  adaptation,
  onUpdateAdaptation,
}: Readonly<{
  campaign: Campaign;
  content: CampaignContent;
  adaptation: PlatformAdaptation;
  onUpdateAdaptation: CampaignPostReviewProps['onUpdateAdaptation'];
}>) {
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const id = `post-${content.id}-${adaptation.variantId}`;
  const warnings = adaptationWarnings(adaptation);
  const isLocked = adaptation.status === 'scheduled' || adaptation.status === 'published';
  const feature = SETUP_FEATURE_BY_PLATFORM[adaptation.platformId];

  const update = (updates: Partial<PlatformAdaptation>) => {
    setError(null);
    setNotice(null);
    onUpdateAdaptation(content.id, adaptation.platformId, updates);
  };

  const approveAndSchedule = async () => {
    setError(null);
    setNotice(null);
    if (!adaptation.scheduledTime) {
      setError('Pick a date and time first.');
      return;
    }
    if (new Date(adaptation.scheduledTime).getTime() <= Date.now()) {
      setError('Pick a time in the future.');
      return;
    }
    if (warnings.length > 0) {
      setError('Fix the points above before scheduling.');
      return;
    }
    setIsBusy(true);
    try {
      const envelope = await loadSavedVersion(campaign.id, content, adaptation);
      const contentHash = envelope.contentHashes[content.id];
      await postJson(`/api/campaigns/${encodeURIComponent(campaign.id)}/approvals`, {
        version: envelope.version,
        contentId: content.id,
        variantId: adaptation.variantId,
        state: 'approved',
        contentHash,
      });
      await postJson('/api/scheduler', {
        type: 'campaign_post',
        campaignId: campaign.id,
        campaignVersion: envelope.version,
        contentHash,
        variantId: adaptation.variantId,
        contentId: content.id,
        platformId: adaptation.platformId,
        content: {
          text: adaptation.content,
          ...(adaptation.mediaUrls?.length ? { mediaUrls: adaptation.mediaUrls } : {}),
          ...(adaptation.hashtags?.length ? { hashtags: adaptation.hashtags } : {}),
        },
        scheduledTime: adaptation.scheduledTime,
        timezone: campaign.schedule.timezone,
        idempotencyKey: `campaign-post:${campaign.id}:${adaptation.variantId}:${contentHash}`,
      });
      onUpdateAdaptation(content.id, adaptation.platformId, { status: 'scheduled' });
      setNotice('Approved and scheduled.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Scheduling failed. Try again.');
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className={styles.formGroupFull}>
      <label className={styles.formLabel} htmlFor={id}>
        {adaptation.platformName} ({adaptation.content.length}
        {PLATFORM_LIMITS[adaptation.platformId]
          ? ` / ${PLATFORM_LIMITS[adaptation.platformId]}`
          : ''}{' '}
        characters) · {adaptation.status}
      </label>
      {feature ? <PendingNotice features={[feature]} label={adaptation.platformName} /> : null}
      <textarea
        id={id}
        className={styles.formTextarea}
        rows={5}
        value={adaptation.content}
        disabled={isLocked || isBusy}
        onChange={event => update({ content: event.target.value })}
      />
      {isLocked ? null : (
        <MediaUploader
          value={adaptation.mediaUrls ?? []}
          onChange={mediaUrls => update({ mediaUrls })}
          max={adaptation.platformId === 'instagram' ? 10 : 35}
          label={`Media for ${adaptation.platformName}`}
        />
      )}
      <label className={styles.formLabel} htmlFor={`${id}-time`}>
        Publish at (your local time)
      </label>
      <input
        id={`${id}-time`}
        type="datetime-local"
        className={styles.formInput}
        value={toLocalInputValue(adaptation.scheduledTime)}
        disabled={isLocked || isBusy}
        onChange={event => update({ scheduledTime: fromLocalInputValue(event.target.value) })}
      />
      {warnings.map(warning => (
        <span key={warning} className={styles.inputError}>
          {warning}
        </span>
      ))}
      {error ? (
        <span className={styles.inputError} role="alert">
          {error}
        </span>
      ) : null}
      {notice ? <span role="status">{notice}</span> : null}
      {isLocked ? null : (
        <div className={styles.formActions}>
          <Button variant="primary" onClick={() => void approveAndSchedule()} loading={isBusy}>
            Approve and schedule
          </Button>
        </div>
      )}
    </div>
  );
}

/** Lists every platform post in the campaign with its review and scheduling controls. */
export function CampaignPostReview({ campaign, onUpdateAdaptation }: CampaignPostReviewProps) {
  const itemsWithPosts = campaign.contentItems.filter(item => item.adaptations.length > 0);
  if (itemsWithPosts.length === 0) return null;

  return (
    <section className={styles.form}>
      <h2 className={styles.formTitle}>Review and schedule posts</h2>
      <p>
        Edit each post, add its image or video, pick a time, then approve it. Approving schedules
        exactly what you see; any later edit needs a new approval.
      </p>
      {itemsWithPosts.map(item => (
        <div key={item.id} className={styles.formGroupFull}>
          <h3>{item.title}</h3>
          {item.adaptations.map(adaptation => (
            <AdaptationRow
              key={adaptation.variantId}
              campaign={campaign}
              content={item}
              adaptation={adaptation}
              onUpdateAdaptation={onUpdateAdaptation}
            />
          ))}
        </div>
      ))}
    </section>
  );
}

export default CampaignPostReview;
