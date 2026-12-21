import { z } from 'zod';
import { PublishUnconfirmedError } from '@/lib/scheduler/errors';
import type { ScheduledJob } from '@/lib/scheduler/types';
import {
  isBrandedContent,
  type TikTokCreatorSummary,
  type TikTokPostSettings,
} from './post-settings';
import {
  readTikTokJson,
  TIKTOK_API_BASE_URL,
  TikTokRequestError,
  tikTokApiErrorFrom,
  withTikTokTimeout,
} from './oauth';

export const TIKTOK_CAPTION_MAX_LENGTH = 2200;
export const TIKTOK_PHOTO_TITLE_MAX_LENGTH = 90;
export const TIKTOK_MAX_PHOTOS = 35;
const DEFAULT_POLL_INTERVAL_MS = 5_000;
/** About ten minutes of polling at the default interval. */
const DEFAULT_MAX_POLL_ATTEMPTS = 120;

const VIDEO_EXTENSIONS = new Set(['mp4', 'mov', 'webm']);
const PHOTO_EXTENSIONS = new Set(['jpg', 'jpeg', 'webp']);

export const TIKTOK_PRIVACY_LEVELS = [
  'PUBLIC_TO_EVERYONE',
  'MUTUAL_FOLLOW_FRIENDS',
  'FOLLOWER_OF_CREATOR',
  'SELF_ONLY',
] as const;
export type TikTokPrivacyLevel = (typeof TIKTOK_PRIVACY_LEVELS)[number];

const creatorInfoSchema = z.object({
  data: z.object({
    creator_username: z.string().optional(),
    creator_nickname: z.string().optional(),
    creator_avatar_url: z.string().optional(),
    privacy_level_options: z.array(z.string()).default([]),
    comment_disabled: z.boolean().optional(),
    duet_disabled: z.boolean().optional(),
    stitch_disabled: z.boolean().optional(),
    max_video_post_duration_sec: z.number().optional(),
  }),
});

const initSchema = z.object({
  data: z.object({ publish_id: z.string().min(1) }),
});

const statusSchema = z.object({
  data: z.object({
    status: z.string(),
    fail_reason: z.string().optional(),
    publicaly_available_post_id: z.array(z.union([z.number(), z.string()])).optional(),
  }),
});

export type TikTokCreatorInfo = z.infer<typeof creatorInfoSchema>['data'];

export type TikTokMedia =
  | { kind: 'video'; videoUrl: string }
  | { kind: 'photo'; photoUrls: string[] };

export interface TikTokPublishOptions {
  /** Whether TikTok's audit has passed; unaudited apps can only post privately. */
  audited: boolean;
  fetch?: typeof fetch;
  sleep?: (milliseconds: number) => Promise<void>;
  pollIntervalMs?: number;
  maxPollAttempts?: number;
}

export interface TikTokPublishOutcome {
  /** TikTok's public post id once the post is public, otherwise the publish id. */
  platformPostId: string;
  publishId: string;
  publicPostId?: string;
  privacy: TikTokPrivacyLevel;
  mediaType: 'VIDEO' | 'PHOTO';
  /**
   * PUBLISH_COMPLETE, or PROCESSING when TikTok was still working on the post
   * when polling stopped. The post is not re-sent in that case, so it cannot
   * go out twice.
   */
  status: 'PUBLISH_COMPLETE';
  creatorUsername?: string;
  url: string;
}

function defaultSleep(milliseconds: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

function isPrivacyLevel(value: string | undefined): value is TikTokPrivacyLevel {
  return (TIKTOK_PRIVACY_LEVELS as readonly string[]).includes(value ?? '');
}

/**
 * TikTok keeps every post from an unaudited app private, so SELF_ONLY is used
 * there whatever else is offered. An audited app posts publicly when the
 * creator's account allows it, or at the level the job asked for when the
 * creator offers that level.
 */
export function chooseTikTokPrivacyLevel(
  options: readonly string[],
  audited: boolean,
  requested?: string
): TikTokPrivacyLevel {
  if (!audited) return 'SELF_ONLY';
  if (isPrivacyLevel(requested) && options.includes(requested)) return requested;
  if (options.includes('PUBLIC_TO_EVERYONE')) return 'PUBLIC_TO_EVERYONE';
  if (options.includes('SELF_ONLY') || options.length === 0) return 'SELF_ONLY';
  const offered = options.find(isPrivacyLevel);
  if (offered) return offered;
  throw new TikTokRequestError(
    400,
    'privacy_level_unavailable',
    'The TikTok account offers no privacy level this app can post with'
  );
}

/**
 * The privacy level the person chose on the post screen. It is sent as chosen,
 * never swapped for another: if the account no longer offers it, or TikTok has
 * not audited the app and it isn't "Only me", the post is refused instead.
 */
export function chosenTikTokPrivacyLevel(
  options: readonly string[],
  audited: boolean,
  settings: TikTokPostSettings
): TikTokPrivacyLevel {
  const chosen = settings.privacyLevel;
  if (!audited && chosen !== 'SELF_ONLY') {
    throw new TikTokRequestError(
      400,
      'privacy_level_unavailable',
      'Until TikTok audits this app, posts can only be private (Only me). Choose Only me and schedule the post again.'
    );
  }
  if (options.length > 0 && !options.includes(chosen)) {
    throw new TikTokRequestError(
      400,
      'privacy_level_unavailable',
      'The TikTok account no longer offers the privacy level chosen for this post. Choose another and schedule it again.'
    );
  }
  if (isBrandedContent(settings) && chosen === 'SELF_ONLY') {
    throw new TikTokRequestError(
      400,
      'privacy_level_unavailable',
      'Branded content can’t be private.'
    );
  }
  return chosen;
}

/**
 * Interactions stay off unless the person turned them on, and anything the
 * creator turned off in TikTok stays off. Without saved choices (jobs scheduled
 * before the post screen existed) the creator's own settings are used.
 */
export function tikTokInteractionFlags(
  creator: Pick<TikTokCreatorInfo, 'comment_disabled' | 'duet_disabled' | 'stitch_disabled'>,
  settings: TikTokPostSettings | undefined
): { disableComment: boolean; disableDuet: boolean; disableStitch: boolean } {
  if (!settings) {
    return {
      disableComment: creator.comment_disabled ?? false,
      disableDuet: creator.duet_disabled ?? false,
      disableStitch: creator.stitch_disabled ?? false,
    };
  }
  return {
    disableComment: !settings.allowComment || (creator.comment_disabled ?? false),
    disableDuet: !settings.allowDuet || (creator.duet_disabled ?? false),
    disableStitch: !settings.allowStitch || (creator.stitch_disabled ?? false),
  };
}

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

function photoTitle(text: string): string {
  return truncateUtf16(text.replace(/\s+/g, ' ').trim(), TIKTOK_PHOTO_TITLE_MAX_LENGTH).trim();
}

function mediaExtension(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new TikTokRequestError(400, 'invalid_media_url', `Media URL is not valid: ${url}`);
  }
  if (parsed.protocol !== 'https:') {
    throw new TikTokRequestError(400, 'invalid_media_url', 'TikTok media URLs must use HTTPS');
  }
  const match = /\.([a-z0-9]+)$/i.exec(parsed.pathname);
  return match ? match[1].toLowerCase() : '';
}

/** Decides between a video post and a photo post from the job's media URLs. */
export function classifyTikTokMedia(mediaUrls: readonly string[] | undefined): TikTokMedia {
  const urls = (mediaUrls ?? []).map(url => url.trim()).filter(Boolean);
  if (urls.length === 0) {
    throw new TikTokRequestError(400, 'media_required', 'TikTok posts need a video or photos');
  }
  const videos: string[] = [];
  const photos: string[] = [];
  for (const url of urls) {
    const extension = mediaExtension(url);
    if (VIDEO_EXTENSIONS.has(extension)) {
      videos.push(url);
    } else if (PHOTO_EXTENSIONS.has(extension)) {
      photos.push(url);
    } else if (extension === 'png') {
      throw new TikTokRequestError(
        400,
        'unsupported_image_format',
        'TikTok photo posts accept JPEG or WebP images, not PNG; convert the image and try again'
      );
    } else {
      throw new TikTokRequestError(
        400,
        'unsupported_media_format',
        'TikTok accepts an MP4, MOV or WebM video, or JPEG or WebP photos'
      );
    }
  }
  if (videos.length > 0) {
    if (videos.length > 1 || photos.length > 0) {
      throw new TikTokRequestError(
        400,
        'mixed_media',
        'A TikTok post takes either one video or a set of photos'
      );
    }
    return { kind: 'video', videoUrl: videos[0] };
  }
  if (photos.length > TIKTOK_MAX_PHOTOS) {
    throw new TikTokRequestError(
      400,
      'too_many_photos',
      `TikTok photo posts take at most ${TIKTOK_MAX_PHOTOS} photos`
    );
  }
  return { kind: 'photo', photoUrls: photos };
}

function extractPublicPostId(raw: string, parsed: Array<number | string> | undefined) {
  // Post ids are 64-bit integers, which JSON.parse cannot hold exactly, so read
  // the digits from the raw body.
  const match = /"publicaly_available_post_id"\s*:\s*\[\s*"?(\d+)/.exec(raw);
  if (match) return match[1];
  const first = parsed?.[0];
  return first === undefined ? undefined : String(first);
}

/**
 * Reads the connected account's creator info for the post screen: nickname, the
 * privacy levels it offers, interactions it has turned off and the longest video
 * it can post. TikTok answers with an error when the creator can't post right now.
 */
export async function fetchTikTokCreatorSummary(
  accessToken: string,
  fetchImpl: typeof fetch = fetch
): Promise<TikTokCreatorSummary> {
  const result = await withTikTokTimeout(async signal => {
    const response = await fetchImpl(`${TIKTOK_API_BASE_URL}/v2/post/publish/creator_info/query/`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      cache: 'no-store',
      signal,
    });
    const read = await readTikTokJson(response);
    const error = tikTokApiErrorFrom(response.status, read.body);
    if (error) throw error;
    return read;
  });
  const creator = creatorInfoSchema.parse(result.body).data;
  return {
    nickname:
      creator.creator_nickname?.trim() || creator.creator_username?.trim() || 'your account',
    ...(creator.creator_username ? { username: creator.creator_username } : {}),
    ...(creator.creator_avatar_url ? { avatarUrl: creator.creator_avatar_url } : {}),
    privacyLevelOptions: creator.privacy_level_options.filter(isPrivacyLevel),
    commentDisabled: creator.comment_disabled ?? false,
    duetDisabled: creator.duet_disabled ?? false,
    stitchDisabled: creator.stitch_disabled ?? false,
    ...(creator.max_video_post_duration_sec
      ? { maxVideoPostDurationSec: creator.max_video_post_duration_sec }
      : {}),
  };
}

export async function publishTikTokPost(
  accessToken: string,
  content: ScheduledJob['content'],
  options: TikTokPublishOptions
): Promise<TikTokPublishOutcome> {
  const fetchImpl = options.fetch ?? fetch;
  const sleep = options.sleep ?? defaultSleep;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const maxPollAttempts = options.maxPollAttempts ?? DEFAULT_MAX_POLL_ATTEMPTS;

  async function call(path: string, body?: unknown): Promise<{ raw: string; body: unknown }> {
    return withTikTokTimeout(async signal => {
      const response = await fetchImpl(`${TIKTOK_API_BASE_URL}${path}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: 'no-store',
        signal,
      });
      const result = await readTikTokJson(response);
      const error = tikTokApiErrorFrom(response.status, result.body);
      if (error) throw error;
      return result;
    });
  }

  // Check the media before calling TikTok, so a bad job fails without a request.
  const media = classifyTikTokMedia(content.mediaUrls);
  const caption = buildTikTokCaption(content);

  const creator = creatorInfoSchema.parse(
    (await call('/v2/post/publish/creator_info/query/')).body
  ).data;
  const settings = content.tiktok;
  const privacy = settings
    ? chosenTikTokPrivacyLevel(creator.privacy_level_options, options.audited, settings)
    : chooseTikTokPrivacyLevel(
        creator.privacy_level_options,
        options.audited,
        content.tiktokPrivacyLevel
      );
  const interactions = tikTokInteractionFlags(creator, settings);
  const brand = {
    brand_content_toggle: settings ? isBrandedContent(settings) : false,
    brand_organic_toggle: settings
      ? settings.commercialContent.enabled && settings.commercialContent.yourBrand
      : false,
  };

  let initResult: { raw: string; body: unknown };
  if (media.kind === 'video') {
    initResult = await call('/v2/post/publish/video/init/', {
      post_info: {
        title: caption,
        privacy_level: privacy,
        disable_comment: interactions.disableComment,
        disable_duet: interactions.disableDuet,
        disable_stitch: interactions.disableStitch,
        ...brand,
      },
      source_info: { source: 'PULL_FROM_URL', video_url: media.videoUrl },
    });
  } else {
    initResult = await call('/v2/post/publish/content/init/', {
      media_type: 'PHOTO',
      post_mode: 'DIRECT_POST',
      post_info: {
        title: photoTitle(content.text),
        description: caption,
        privacy_level: privacy,
        disable_comment: interactions.disableComment,
        ...brand,
      },
      source_info: {
        source: 'PULL_FROM_URL',
        photo_images: media.photoUrls,
        photo_cover_index: 0,
      },
    });
  }
  const publishId = initSchema.parse(initResult.body).data.publish_id;

  const username = creator.creator_username?.trim() || undefined;
  const mediaType = media.kind === 'video' ? 'VIDEO' : 'PHOTO';
  const profileUrl = username
    ? `https://www.tiktok.com/@${encodeURIComponent(username)}`
    : 'https://www.tiktok.com/';

  // TikTok has accepted the post from here on. Any failure to read its status must not
  // be retried, because a retry would start a second post while the first may finish.
  const unconfirmed = (reason: string) =>
    new PublishUnconfirmedError(
      'PUBLISH_UNCONFIRMED',
      `TikTok accepted the post (publish id ${publishId}) but ${reason}. Check the TikTok account before scheduling it again.`,
      publishId
    );

  for (let attempt = 0; attempt < maxPollAttempts; attempt += 1) {
    await sleep(pollIntervalMs);
    let result: { raw: string; body: unknown };
    let status: z.infer<typeof statusSchema>['data'];
    try {
      result = await call('/v2/post/publish/status/fetch/', { publish_id: publishId });
      status = statusSchema.parse(result.body).data;
    } catch {
      throw unconfirmed('OmniPost could not read its publishing status');
    }
    if (status.status === 'FAILED') {
      throw new TikTokRequestError(
        422,
        'publish_failed',
        `TikTok could not publish the post${status.fail_reason ? `: ${status.fail_reason}` : ''}`
      );
    }
    if (status.status === 'PUBLISH_COMPLETE') {
      const publicPostId = extractPublicPostId(result.raw, status.publicaly_available_post_id);
      const url =
        publicPostId && username ? `${profileUrl}/${media.kind}/${publicPostId}` : profileUrl;
      return {
        platformPostId: publicPostId ?? publishId,
        publishId,
        publicPostId,
        privacy,
        mediaType,
        status: 'PUBLISH_COMPLETE',
        creatorUsername: username,
        url,
      };
    }
  }

  throw unconfirmed('it was still processing when OmniPost stopped checking');
}
