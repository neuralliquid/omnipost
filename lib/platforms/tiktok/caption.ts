/**
 * TikTok captions: the post text plus its hashtags, within TikTok's limit.
 * Shared by the publisher and the post screen's preview, so the person sees the
 * caption that will be sent. Safe to import from client components.
 */

import type { ScheduledJob } from '@/lib/scheduler/types';

export const TIKTOK_CAPTION_MAX_LENGTH = 2200;

function normalizeHashtag(tag: string): string | null {
  const bare = tag.trim().replace(/^#+/, '');
  return bare && !/\s/.test(bare) ? `#${bare}` : null;
}

function hasHashtag(text: string, hashtag: string): boolean {
  const escaped = hashtag.slice(1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}\\p{N}_])#${escaped}(?![\\p{L}\\p{N}_])`, 'iu').test(text);
}

/** Cuts a string to at most `max` UTF-16 units without splitting a surrogate pair. */
export function truncateUtf16(value: string, max: number): string {
  if (value.length <= max) return value;
  let cut = value.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);
  return cut;
}

/**
 * The post text followed by any hashtags it doesn't already contain, within
 * TikTok's 2200-character caption limit. A hashtag that would not fit is left
 * out rather than cut.
 */
export function buildTikTokCaption(content: Pick<ScheduledJob['content'], 'text' | 'hashtags'>) {
  let caption = truncateUtf16(content.text.trim(), TIKTOK_CAPTION_MAX_LENGTH);
  const missing: string[] = [];
  for (const tag of content.hashtags ?? []) {
    const hashtag = normalizeHashtag(tag);
    if (!hashtag || hasHashtag(caption, hashtag)) continue;
    if (missing.some(existing => existing.toLowerCase() === hashtag.toLowerCase())) continue;
    missing.push(hashtag);
  }
  let added = 0;
  for (const hashtag of missing) {
    const separator = added > 0 ? ' ' : caption ? '\n\n' : '';
    if (caption.length + separator.length + hashtag.length > TIKTOK_CAPTION_MAX_LENGTH) continue;
    caption += separator + hashtag;
    added += 1;
  }
  return caption;
}
