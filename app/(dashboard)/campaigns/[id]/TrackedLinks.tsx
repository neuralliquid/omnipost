'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui';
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
  posts: PostLink[];
  channels: ChannelLink[];
}

interface TrackedLinksProps {
  campaignId: string;
  /** Changes whenever the campaign is edited, so links are read again after it saves. */
  revision: string;
}

const RELOAD_DELAY_MS = 1500;

export function TrackedLinks({ campaignId, revision }: TrackedLinksProps) {
  const [links, setLinks] = useState<LinksResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    // Edits are saved in the background, so wait briefly before reading links back.
    const timeout = globalThis.setTimeout(async () => {
      try {
        const response = await fetch(`/api/campaigns/${encodeURIComponent(campaignId)}/links`, {
          credentials: 'include',
          cache: 'no-store',
        });
        if (!response.ok) throw new Error(`Links request failed with status ${response.status}`);
        const payload = (await response.json()) as LinksResponse;
        if (!cancelled) {
          setLinks(payload);
          setError(null);
        }
      } catch {
        if (!cancelled) setError('Tracked links could not be loaded. Save the campaign and retry.');
      }
    }, RELOAD_DELAY_MS);
    return () => {
      cancelled = true;
      globalThis.clearTimeout(timeout);
    };
  }, [campaignId, revision]);

  const copy = useCallback(async (key: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(key);
    } catch {
      setCopied(null);
    }
  }, []);

  return (
    <div className={styles.campaignCard} style={{ marginBottom: '2rem' }}>
      <h3 style={{ marginBottom: '0.5rem' }}>Tracked links</h3>
      {error ? <p role="alert">{error}</p> : null}
      {!error && links && !links.configured ? (
        <p>Edit the campaign and add a landing page and UTM campaign name to get tracked links.</p>
      ) : null}
      {!error && links?.configured ? (
        <>
          <p style={{ marginBottom: '1rem' }}>
            Use these in ads, posts made outside OmniPost and outreach. In OmniPost posts, write{' '}
            <code>{'{{tracked_link}}'}</code> where the link should go.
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
                  aria-label={`Copy ${link.label} link`}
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
