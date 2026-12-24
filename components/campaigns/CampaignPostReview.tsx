/**
 * Campaign post review: edit each platform post, attach media, then approve and
 * schedule it. Approval and scheduling go through the server, which checks that
 * the post being queued is exactly the approved, saved version.
 */

'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui';
import { MediaUploader } from '@/components/media/MediaUploader';
import { PendingNotice } from '@/components/setup/PendingNotice';
import {
  adaptationWarnings,
  MAX_SAVED_MEDIA,
  MEDIA_ACCEPT,
  MEDIA_LIMITS,
  PLATFORM_LIMITS,
} from '@/lib/campaigns/post-warnings';
import {
  EMPTY_TIKTOK_POST_DRAFT,
  tikTokDraftProblem,
  tikTokDraftToSettings,
  tikTokMediaKind,
  type TikTokCreatorSummary,
  type TikTokPostDraft,
} from '@/lib/platforms/tiktok/post-settings';
import { buildTikTokCaption } from '@/lib/platforms/tiktok/caption';
import type { SetupFeature } from '@/lib/setup/steps';
import { TikTokPostSettings } from './TikTokPostSettings';
import type { Campaign, CampaignContent, PlatformAdaptation } from '@/types/campaign';
import styles from '@/styles/Campaign.module.css';

const SETUP_FEATURE_BY_PLATFORM: Record<string, SetupFeature> = {
  linkedin: 'linkedin',
  facebook: 'facebook',
  instagram: 'instagram',
  tiktok: 'tiktok',
};

/** The tracked-link placeholder, which approval replaces with the campaign's link. */
const TRACKED_LINK_PREVIEW_TOKEN = '{{tracked_link}}';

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

type TikTokCreatorState =
  | { state: 'loading' }
  | { state: 'ready'; creator: TikTokCreatorSummary; accountId: string; audited: boolean }
  | { state: 'error'; message: string };

/**
 * Reads the connected TikTok account's posting options once for the whole review,
 * shared by every TikTok post on it. `retry` reads them again.
 */
function useTikTokCreator(enabled: boolean): {
  tiktok: TikTokCreatorState | null;
  retry: () => void;
} {
  const [creatorState, setCreatorState] = useState<TikTokCreatorState | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setCreatorState({ state: 'loading' });
    void (async () => {
      try {
        const response = await fetch('/api/platforms/tiktok/creator-info', { cache: 'no-store' });
        const payload = (await response.json().catch(() => null)) as
          | ({
              creator?: TikTokCreatorSummary;
              accountId?: string;
              audited?: boolean;
            } & ApiErrorBody)
          | null;
        if (cancelled) return;
        if (!response.ok || !payload?.creator || !payload.accountId) {
          setCreatorState({
            state: 'error',
            message:
              payload?.message ?? 'OmniPost couldn’t read your TikTok account. Try again later.',
          });
          return;
        }
        setCreatorState({
          state: 'ready',
          creator: payload.creator,
          accountId: payload.accountId,
          audited: payload.audited === true,
        });
      } catch {
        if (!cancelled) {
          setCreatorState({
            state: 'error',
            message: 'OmniPost couldn’t read your TikTok account. Try again later.',
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, attempt]);
  return {
    tiktok: enabled ? creatorState : null,
    retry: () => setAttempt(value => value + 1),
  };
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

function AdaptationRow({
  campaign,
  content,
  adaptation,
  onUpdateAdaptation,
  tiktokAccount,
  onRetryTikTok,
}: Readonly<{
  campaign: Campaign;
  content: CampaignContent;
  adaptation: PlatformAdaptation;
  onUpdateAdaptation: CampaignPostReviewProps['onUpdateAdaptation'];
  tiktokAccount: TikTokCreatorState | null;
  onRetryTikTok: () => void;
}>) {
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const id = `post-${content.id}-${adaptation.variantId}`;
  const warnings = adaptationWarnings(campaign, adaptation);
  const isLocked = adaptation.status === 'scheduled' || adaptation.status === 'published';
  const feature = SETUP_FEATURE_BY_PLATFORM[adaptation.platformId];
  const isTikTok = adaptation.platformId === 'tiktok';
  const tiktok = isTikTok && !isLocked ? tiktokAccount : null;
  const [tiktokDraft, setTikTokDraft] = useState<TikTokPostDraft>(EMPTY_TIKTOK_POST_DRAFT);
  // Keyed by the video it was read from, so a new upload is measured again.
  const [videoDuration, setVideoDuration] = useState<{ url: string; seconds: number | null }>();
  const mediaKind = tikTokMediaKind(adaptation.mediaUrls);
  const videoDurationSec =
    mediaKind === 'video' && videoDuration && videoDuration.url === adaptation.mediaUrls?.[0]
      ? videoDuration.seconds
      : undefined;
  const tiktokProblem = !isTikTok
    ? null
    : tiktok?.state === 'ready'
      ? tikTokDraftProblem(tiktokDraft, {
          creator: tiktok.creator,
          audited: tiktok.audited,
          mediaKind,
          videoDurationSec,
        })
      : tiktok?.state === 'error'
        ? tiktok.message
        : 'Loading your TikTok account…';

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
    if (tiktokProblem) {
      setError(tiktokProblem);
      return;
    }
    const tiktokSettings =
      isTikTok && tiktok?.state === 'ready'
        ? tikTokDraftToSettings(tiktokDraft, { creator: tiktok.creator, mediaKind })
        : undefined;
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
          ...(tiktokSettings ? { tiktok: tiktokSettings } : {}),
        },
        scheduledTime: adaptation.scheduledTime,
        timezone: campaign.schedule.timezone,
        idempotencyKey: `campaign-post:${campaign.id}:${adaptation.variantId}:${contentHash}`,
        ...(isTikTok && tiktok?.state === 'ready' ? { expectedAccountId: tiktok.accountId } : {}),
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
        aria-describedby={warnings.length > 0 ? `${id}-warnings` : undefined}
        onChange={event => update({ content: event.target.value })}
      />
      {adaptation.hashtags?.length ? (
        <p>
          Hashtags added after the text when it posts, where they fit:{' '}
          {adaptation.hashtags.map(tag => (tag.startsWith('#') ? tag : `#${tag}`)).join(' ')}
        </p>
      ) : null}
      {isLocked ? null : (
        <MediaUploader
          value={adaptation.mediaUrls ?? []}
          onChange={mediaUrls => update({ mediaUrls })}
          max={MEDIA_LIMITS[adaptation.platformId] ?? MAX_SAVED_MEDIA}
          accept={MEDIA_ACCEPT[adaptation.platformId]}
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
      {isTikTok && !isLocked && tiktok?.state === 'ready' ? (
        <TikTokPostSettings
          id={`${id}-tiktok`}
          creator={tiktok.creator}
          audited={tiktok.audited}
          draft={tiktokDraft}
          onChange={draft => {
            setError(null);
            setTikTokDraft(draft);
          }}
          mediaKind={mediaKind}
          mediaUrls={adaptation.mediaUrls ?? []}
          caption={buildTikTokCaption({
            // OmniPost puts the campaign's tracked link here when the post is approved.
            text: adaptation.content.split(TRACKED_LINK_PREVIEW_TOKEN).join('[your tracked link]'),
            hashtags: adaptation.hashtags,
          })}
          disabled={isBusy}
          onVideoDuration={(url, seconds) => setVideoDuration({ url, seconds })}
        />
      ) : null}
      {isTikTok && !isLocked && tiktok?.state === 'error' ? (
        <span className={styles.fieldErrorText} role="alert">
          {tiktok.message}{' '}
          <Button variant="secondary" size="sm" onClick={onRetryTikTok}>
            Try again
          </Button>
        </span>
      ) : null}
      {warnings.length > 0 ? (
        <div id={`${id}-warnings`}>
          {warnings.map(warning => (
            <span key={warning} className={styles.fieldErrorText}>
              {warning}
            </span>
          ))}
        </div>
      ) : null}
      {error ? (
        <span className={styles.fieldErrorText} role="alert">
          {error}
        </span>
      ) : null}
      {notice ? <span role="status">{notice}</span> : null}
      {isLocked ? null : (
        <div className={styles.formActions}>
          <span title={tiktokProblem ?? undefined}>
            <Button
              variant="primary"
              onClick={() => void approveAndSchedule()}
              loading={isBusy}
              disabled={Boolean(tiktokProblem)}
            >
              Approve and schedule
              <span className="sr-only">
                : {content.title} on {adaptation.platformName}
              </span>
            </Button>
          </span>
          {tiktokProblem && tiktok?.state === 'ready' ? <span>{tiktokProblem}</span> : null}
        </div>
      )}
    </div>
  );
}

/** Lists every platform post in the campaign with its review and scheduling controls. */
export function CampaignPostReview({ campaign, onUpdateAdaptation }: CampaignPostReviewProps) {
  const itemsWithPosts = campaign.contentItems.filter(item => item.adaptations.length > 0);
  const needsTikTok = itemsWithPosts.some(item =>
    item.adaptations.some(
      adaptation =>
        adaptation.platformId === 'tiktok' &&
        adaptation.status !== 'scheduled' &&
        adaptation.status !== 'published'
    )
  );
  const { tiktok, retry } = useTikTokCreator(needsTikTok);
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
              tiktokAccount={tiktok}
              onRetryTikTok={retry}
            />
          ))}
        </div>
      ))}
    </section>
  );
}

export default CampaignPostReview;
