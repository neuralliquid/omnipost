import type { Campaign, PlatformAdaptation } from '@/types/campaign';

/** Checks a campaign post before approval, so a problem shows before scheduling fails. */

export const PLATFORM_LIMITS: Record<string, number> = {
  twitter: 280,
  linkedin: 3000,
  'linkedin-page': 3000,
  facebook: 63206,
  instagram: 2200,
  tiktok: 2200,
};

const MEDIA_REQUIRED = new Set(['instagram', 'tiktok']);

/** The saved campaign keeps at most this many media items per post. */
export const MAX_SAVED_MEDIA = 20;

export const MEDIA_LIMITS: Record<string, number> = { instagram: 10 };

export const MEDIA_ACCEPT: Record<string, string> = {
  tiktok: 'image/jpeg,image/webp,video/mp4,video/quicktime',
};

const VIDEO_EXTENSIONS = new Set(['mp4', 'mov', 'webm', 'm4v']);
const TIKTOK_PHOTO_EXTENSIONS = new Set(['jpg', 'jpeg', 'webp']);

function mediaExtension(url: string): string {
  try {
    const path = new URL(url).pathname;
    const dot = path.lastIndexOf('.');
    return dot >= 0 ? path.slice(dot + 1).toLowerCase() : '';
  } catch {
    return '';
  }
}

function mediaWarnings(platformId: string, mediaUrls: readonly string[]): string[] {
  if (mediaUrls.length === 0) return [];
  const extensions = mediaUrls.map(mediaExtension);
  const videos = extensions.filter(extension => VIDEO_EXTENSIONS.has(extension)).length;

  if (platformId === 'tiktok') {
    const warnings: string[] = [];
    if (extensions.some(extension => extension === 'png')) {
      warnings.push('TikTok photo posts take JPEG or WebP images, not PNG.');
    } else if (
      extensions.some(
        extension => !VIDEO_EXTENSIONS.has(extension) && !TIKTOK_PHOTO_EXTENSIONS.has(extension)
      )
    ) {
      warnings.push('TikTok takes an MP4 or MOV video, or JPEG or WebP photos.');
    }
    if (videos > 1 || (videos === 1 && mediaUrls.length > 1)) {
      warnings.push('A TikTok post takes either one video or a set of photos, not both.');
    }
    return warnings;
  }

  if (platformId === 'facebook' && videos > 0 && mediaUrls.length > 1) {
    return ['A Facebook post with a video can only have that one video. Remove the other items.'];
  }
  return [];
}

function hasTracking(campaign: Campaign): boolean {
  return Boolean(campaign.tracking?.landingUrl && campaign.tracking.utmCampaign);
}

export function adaptationWarnings(campaign: Campaign, adaptation: PlatformAdaptation): string[] {
  const warnings: string[] = [];
  const limit = PLATFORM_LIMITS[adaptation.platformId];
  if (limit && adaptation.content.length > limit) {
    warnings.push(`${adaptation.content.length} of ${limit} characters, too long to publish.`);
  }
  if (MEDIA_REQUIRED.has(adaptation.platformId) && !adaptation.mediaUrls?.length) {
    warnings.push(`${adaptation.platformName} needs an image or video before it can be scheduled.`);
  }
  warnings.push(...mediaWarnings(adaptation.platformId, adaptation.mediaUrls ?? []));
  // With tracking set, the server swaps the placeholder for this post's tracked link.
  if (adaptation.content.includes('{{tracked_link}}') && !hasTracking(campaign)) {
    warnings.push(
      'Add a landing URL and UTM campaign to this campaign so {{tracked_link}} becomes a tracked link, or replace it with a link.'
    );
  }
  return warnings;
}
