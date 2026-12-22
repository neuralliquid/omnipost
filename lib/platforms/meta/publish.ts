import { z } from 'zod';
import type { ScheduledJob } from '@/lib/scheduler/types';
import { VAULT_HELD_ACCOUNT } from '@/lib/vault/held-token';
import { type MetaFetch, metaGraphRequest, MetaRequestError } from './oauth';

export const FACEBOOK_CAPTION_MAX_LENGTH = 63206;
export const INSTAGRAM_CAPTION_MAX_LENGTH = 2200;
export const INSTAGRAM_MAX_HASHTAGS = 30;
export const INSTAGRAM_MAX_CAROUSEL_ITEMS = 10;

export type MetaPublishContent = Pick<ScheduledJob['content'], 'text' | 'mediaUrls' | 'hashtags'>;

export interface MetaPublishTarget {
  accessToken: string;
  accountId: string;
}

export interface MetaPublishedPost {
  platformPostId: string;
  url: string;
}

export interface MetaPublishDependencies {
  fetchImpl?: MetaFetch;
  sleep?: (milliseconds: number) => Promise<void>;
  /** Delay between Instagram container status checks. */
  pollIntervalMs?: number;
  /** Status checks before giving up; 100 checks 3 seconds apart is about five minutes. */
  maxPollAttempts?: number;
}

type MediaKind = 'image' | 'video';
interface MediaItem {
  url: string;
  kind: MediaKind;
}

const idSchema = z.object({ id: z.string().min(1) });
const photoSchema = z.object({ id: z.string().min(1), post_id: z.string().min(1).optional() });
const containerStatusSchema = z.object({
  status_code: z.string().optional(),
  status: z.string().optional(),
});
const permalinkSchema = z.object({ permalink: z.string().url().optional() });

const VIDEO_EXTENSION = /\.(mp4|mov)$/i;
const HASHTAG_PATTERN = /#([\p{L}\p{N}_]+)/gu;
const HASHTAG_BODY = /^[\p{L}\p{N}_]+$/u;

function defaultSleep(milliseconds: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

function badRequest(message: string): MetaRequestError {
  return new MetaRequestError(400, undefined, message);
}

function segment(id: string): string {
  return encodeURIComponent(id);
}

function classifyMedia(mediaUrls: readonly string[] | undefined): MediaItem[] {
  return (mediaUrls ?? []).map(raw => {
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      throw badRequest('Media URL is not a valid URL');
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw badRequest('Media URL must be a public web address');
    }
    return {
      url: parsed.toString(),
      kind: VIDEO_EXTENSION.test(parsed.pathname) ? 'video' : 'image',
    };
  });
}

/**
 * Builds the post text: the text as written, then any hashtags that are not
 * already in it. Hashtags are added only while the caption stays within
 * maxLength (and maxHashtags, where the platform caps them).
 */
export function buildMetaCaption(
  text: string,
  hashtags: readonly string[] | undefined,
  maxLength: number,
  maxHashtags = Number.POSITIVE_INFINITY
): string {
  const base = text.trim();
  if (base.length > maxLength) {
    throw badRequest(`Caption exceeds ${maxLength} characters`);
  }
  const present = new Set(
    Array.from(base.matchAll(HASHTAG_PATTERN), match => match[1].toLowerCase())
  );
  let tagCount = present.size;
  const added: string[] = [];
  let caption = base;

  for (const raw of hashtags ?? []) {
    const tag = raw.trim().replace(/^#+/, '');
    if (!HASHTAG_BODY.test(tag) || present.has(tag.toLowerCase())) continue;
    if (tagCount >= maxHashtags) break;
    const candidate = added.length
      ? `${caption} #${tag}`
      : `${caption}${caption ? '\n\n' : ''}#${tag}`;
    if (candidate.length > maxLength) break;
    caption = candidate;
    added.push(tag);
    present.add(tag.toLowerCase());
    tagCount += 1;
  }
  return caption;
}

function facebookPostUrl(postId: string): string {
  const [pageId, storyId] = postId.split('_');
  return storyId
    ? `https://www.facebook.com/${segment(pageId)}/posts/${segment(storyId)}`
    : `https://www.facebook.com/${segment(postId)}`;
}

/**
 * Publishes to a Facebook Page: text to the feed, one image as a photo post,
 * one video as a video post, several images as one feed post with the photos
 * attached (each uploaded unpublished first).
 */
export async function publishFacebookPagePost(
  account: MetaPublishTarget,
  content: MetaPublishContent,
  dependencies: MetaPublishDependencies = {}
): Promise<MetaPublishedPost> {
  const { fetchImpl } = dependencies;
  const page = segment(account.accountId);
  const message = buildMetaCaption(content.text, content.hashtags, FACEBOOK_CAPTION_MAX_LENGTH);
  const media = classifyMedia(content.mediaUrls);
  const post = (path: string, params: Record<string, string>) =>
    ({ method: 'POST', path, accessToken: account.accessToken, params, fetchImpl }) as const;
  const withText = (params: Record<string, string>, key: string) =>
    message ? { ...params, [key]: message } : params;

  if (media.length === 0) {
    if (!message) throw badRequest('A Facebook post needs text or media');
    const result = await metaGraphRequest(post(`/${page}/feed`, { message }), idSchema);
    return { platformPostId: result.id, url: facebookPostUrl(result.id) };
  }

  if (media.length === 1 && media[0].kind === 'video') {
    const result = await metaGraphRequest(
      post(`/${page}/videos`, withText({ file_url: media[0].url }, 'description')),
      idSchema
    );
    return {
      platformPostId: result.id,
      // The vault keeps the Page id to itself; Facebook also opens a video by id alone.
      url:
        account.accountId === VAULT_HELD_ACCOUNT
          ? `https://www.facebook.com/watch/?v=${segment(result.id)}`
          : `https://www.facebook.com/${page}/videos/${segment(result.id)}`,
    };
  }

  if (media.some(item => item.kind === 'video')) {
    throw badRequest('A Facebook post with several media items supports images only');
  }

  if (media.length === 1) {
    const result = await metaGraphRequest(
      post(`/${page}/photos`, withText({ url: media[0].url }, 'caption')),
      photoSchema
    );
    return result.post_id
      ? { platformPostId: result.post_id, url: facebookPostUrl(result.post_id) }
      : {
          platformPostId: result.id,
          url: `https://www.facebook.com/photo/?fbid=${segment(result.id)}`,
        };
  }

  const photoIds: string[] = [];
  for (const item of media) {
    const photo = await metaGraphRequest(
      post(`/${page}/photos`, { url: item.url, published: 'false' }),
      idSchema
    );
    photoIds.push(photo.id);
  }
  const attached = Object.fromEntries(
    photoIds.map((id, index) => [`attached_media[${index}]`, JSON.stringify({ media_fbid: id })])
  );
  const result = await metaGraphRequest(
    post(`/${page}/feed`, withText(attached, 'message')),
    idSchema
  );
  return { platformPostId: result.id, url: facebookPostUrl(result.id) };
}

async function waitForContainer(
  account: MetaPublishTarget,
  containerId: string,
  dependencies: MetaPublishDependencies
): Promise<void> {
  const sleep = dependencies.sleep ?? defaultSleep;
  const interval = dependencies.pollIntervalMs ?? 3_000;
  const attempts = Math.max(1, dependencies.maxPollAttempts ?? 100);

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const status = await metaGraphRequest(
      {
        path: `/${segment(containerId)}`,
        accessToken: account.accessToken,
        params: { fields: 'status_code,status' },
        fetchImpl: dependencies.fetchImpl,
      },
      containerStatusSchema
    );
    if (status.status_code === 'FINISHED' || status.status_code === 'PUBLISHED') return;
    if (status.status_code === 'ERROR') {
      throw badRequest(
        `Instagram could not process the media${status.status ? `: ${status.status.slice(0, 200)}` : ''}`
      );
    }
    if (status.status_code === 'EXPIRED') {
      throw badRequest('The Instagram media container expired before it was published');
    }
    if (attempt < attempts - 1) await sleep(interval);
  }
  throw new MetaRequestError(504, undefined, 'Instagram media is still processing');
}

/**
 * Publishes to an Instagram professional account: one image as a feed post,
 * one video as a reel, or 2-10 items as a carousel. Each upload is a media
 * container that Instagram processes before media_publish can post it.
 */
export async function publishInstagramMedia(
  account: MetaPublishTarget,
  content: MetaPublishContent,
  dependencies: MetaPublishDependencies = {}
): Promise<MetaPublishedPost> {
  const { fetchImpl } = dependencies;
  const media = classifyMedia(content.mediaUrls);
  if (media.length === 0) throw badRequest('An Instagram post needs at least one image or video');
  if (media.length > INSTAGRAM_MAX_CAROUSEL_ITEMS) {
    throw badRequest(`An Instagram carousel holds at most ${INSTAGRAM_MAX_CAROUSEL_ITEMS} items`);
  }
  const caption = buildMetaCaption(
    content.text,
    content.hashtags,
    INSTAGRAM_CAPTION_MAX_LENGTH,
    INSTAGRAM_MAX_HASHTAGS
  );
  const user = segment(account.accountId);
  const createContainer = (params: Record<string, string>) =>
    metaGraphRequest(
      {
        method: 'POST',
        path: `/${user}/media`,
        accessToken: account.accessToken,
        params,
        fetchImpl,
      },
      idSchema
    );
  const withCaption = (params: Record<string, string>) =>
    caption ? { ...params, caption } : params;

  let containerId: string;
  if (media.length === 1) {
    const [item] = media;
    const container = await createContainer(
      withCaption(
        item.kind === 'video'
          ? { media_type: 'REELS', video_url: item.url }
          : { image_url: item.url }
      )
    );
    containerId = container.id;
  } else {
    const childIds: string[] = [];
    for (const item of media) {
      const child = await createContainer(
        item.kind === 'video'
          ? { media_type: 'VIDEO', video_url: item.url, is_carousel_item: 'true' }
          : { image_url: item.url, is_carousel_item: 'true' }
      );
      await waitForContainer(account, child.id, dependencies);
      childIds.push(child.id);
    }
    const parent = await createContainer(
      withCaption({ media_type: 'CAROUSEL', children: childIds.join(',') })
    );
    containerId = parent.id;
  }

  await waitForContainer(account, containerId, dependencies);
  const published = await metaGraphRequest(
    {
      method: 'POST',
      path: `/${user}/media_publish`,
      accessToken: account.accessToken,
      params: { creation_id: containerId },
      fetchImpl,
    },
    idSchema
  );

  // The post is public from here on: a failed permalink read must not fail the
  // job, or a retry would post it twice.
  let url = 'https://www.instagram.com/';
  try {
    const details = await metaGraphRequest(
      {
        path: `/${segment(published.id)}`,
        accessToken: account.accessToken,
        params: { fields: 'permalink' },
        fetchImpl,
      },
      permalinkSchema
    );
    if (details.permalink) url = details.permalink;
  } catch (error) {
    console.warn('[Instagram] Published, but the permalink could not be read', {
      error: error instanceof Error ? error.message : 'Unknown error',
    });
  }
  return { platformPostId: published.id, url };
}
