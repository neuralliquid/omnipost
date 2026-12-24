'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui';
import type { CampaignTracking } from '@/types/campaign';
import styles from '@/styles/Campaign.module.css';

interface PostLink {
  contentId: string;
  title: string;
  variantId: string;
  platformId: string;
  url?: string;
}

interface ChannelLink {
  channel: string;
  label: string;
  url: string;
}

interface LinksResponse {
  configured: boolean;
  /** The tracking settings the links were built from; null when none are saved. */
  tracking: CampaignTracking | null;
  posts: PostLink[];
  channels: ChannelLink[];
}

interface TrackedLinksProps {
  campaignId: string;
  /** The campaign's updatedAt in the browser. A change reloads the links. */
  updatedAt: string;
  /** The tracking settings on screen. Links are read until the saved copy matches them. */
  tracking?: CampaignTracking;
}

const RETRY_DELAYS_MS = [0, 500, 1000, 2000, 3000, 5000, 8000];
const STALE_MESSAGE = 'Your latest changes are still saving, so these links may be out of date.';
const FAILED_MESSAGE = 'Tracked links could not be loaded.';

function matchesTracking(
  saved: CampaignTracking | null | undefined,
  landingUrl: string,
  utmCampaign: string
): boolean {
  return (saved?.landingUrl ?? '') === landingUrl && (saved?.utmCampaign ?? '') === utmCampaign;
}

export function TrackedLinks({ campaignId, updatedAt, tracking }: TrackedLinksProps) {
  const [links, setLinks] = useState<LinksResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [reloadCount, setReloadCount] = useState(0);
  const landingUrl = tracking?.landingUrl ?? '';
  const utmCampaign = tracking?.utmCampaign ?? '';

  useEffect(() => {
    let cancelled = false;
    let timeout: ReturnType<typeof globalThis.setTimeout> | undefined;

    // Edits are saved in the background. Read links until they were built from the tracking
    // settings on screen, so copied links never use older settings. Comparing the settings
    // themselves avoids trusting the browser's clock against the server's.
    const load = async (attempt: number) => {
      try {
        const response = await fetch(`/api/campaigns/${encodeURIComponent(campaignId)}/links`, {
          credentials: 'include',
          cache: 'no-store',
        });
        if (cancelled) return;
        if (response.ok) {
          const payload = (await response.json()) as LinksResponse;
          if (cancelled) return;
          if (matchesTracking(payload.tracking, landingUrl, utmCampaign)) {
            setLinks(payload);
            setError(null);
            return;
          }
        } else if (response.status !== 404) {
          throw new Error(`Links request failed with status ${response.status}`);
        }
        if (attempt + 1 < RETRY_DELAYS_MS.length) {
          timeout = globalThis.setTimeout(
            () => void load(attempt + 1),
            RETRY_DELAYS_MS[attempt + 1]
          );
        } else {
          setLinks(null);
          setError(STALE_MESSAGE);
        }
      } catch {
        if (!cancelled) setError(FAILED_MESSAGE);
      }
    };

    setLinks(null);
    setError(null);
    void load(0);
    return () => {
      cancelled = true;
      if (timeout) globalThis.clearTimeout(timeout);
    };
  }, [campaignId, updatedAt, landingUrl, utmCampaign, reloadCount]);

  const retry = useCallback(() => setReloadCount(count => count + 1), []);

  const copy = useCallback(async (key: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(key);
    } catch {
      setCopied(null);
    }
  }, []);

  const copiedLabel = links?.channels.find(link => link.channel === copied)?.label;

  return (
    <div className={styles.campaignCard} style={{ marginBottom: '2rem' }}>
      <h3 style={{ marginBottom: '0.5rem' }}>Tracked links</h3>
      {error ? (
        <div role="alert">
          <p style={{ marginBottom: '0.5rem' }}>{error}</p>
          <Button type="button" variant="secondary" onClick={retry}>
            Try again
          </Button>
        </div>
      ) : null}
      {!error && links && !links.configured ? (
        <p>Edit the campaign and add a landing page and UTM campaign name to get tracked links.</p>
      ) : null}
      {!error && links?.configured ? (
        <>
          <p style={{ marginBottom: '1rem' }}>
            Use these in ads, posts made outside OmniPost and outreach. In OmniPost posts, write{' '}
            <code>{'{{tracked_link}}'}</code> where the link should go.
          </p>
          <p role="status" className="sr-only">
            {copiedLabel ? `${copiedLabel} link copied` : ''}
          </p>
          <ul aria-label="Channel links" style={{ listStyle: 'none', padding: 0 }}>
            {links.channels.map(link => (
              <li key={link.channel} style={{ marginBottom: '0.75rem' }}>
                <div style={{ fontWeight: 500 }}>{link.label}</div>
                <code style={{ wordBreak: 'break-all' }}>{link.url}</code>{' '}
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => copy(link.channel, link.url)}
                  aria-label={
                    copied === link.channel
                      ? `Copied ${link.label} link`
                      : `Copy ${link.label} link`
                  }
                >
                  {copied === link.channel ? 'Copied' : 'Copy'}
                </Button>
              </li>
            ))}
          </ul>
          {links.posts.length > 0 ? (
            <>
              <h4 style={{ margin: '1rem 0 0.5rem' }}>OmniPost posts</h4>
              <ul aria-label="Post links" style={{ listStyle: 'none', padding: 0 }}>
                {links.posts.map(post =>
                  post.url ? (
                    <li key={post.variantId} style={{ marginBottom: '0.75rem' }}>
                      <div style={{ fontWeight: 500 }}>
                        {post.title} ({post.platformId})
                      </div>
                      <code style={{ wordBreak: 'break-all' }}>{post.url}</code>
                    </li>
                  ) : null
                )}
              </ul>
            </>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

export default TrackedLinks;
