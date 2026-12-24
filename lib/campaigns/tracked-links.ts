import { createHash } from 'node:crypto';
import type { Campaign, CampaignTracking, PlatformAdaptation } from '@/types/campaign';
import { isCampaignToken } from './token-format';

/**
 * Tracked links that a landing site's own analytics can credit.
 *
 * The vocabulary follows the Mystira marketing attribution runbook: lower-case
 * `utm_source` per network, `utm_medium` of `social`, `paid_social`, `email` or
 * `community`, and a campaign token (`mtk`) of 2 to 16 lower-case letters or
 * digits, which is the only token shape the landing app keeps.
 */

export const TRACKED_LINK_PLACEHOLDER = '{{tracked_link}}';

const PLATFORM_SOURCES: Record<string, string> = {
  facebook: 'facebook',
  instagram: 'instagram',
  linkedin: 'linkedin',
  'linkedin-page': 'linkedin',
  tiktok: 'tiktok',
  twitter: 'x',
  pinterest: 'pinterest',
};

export type TrackedChannelId =
  | 'facebook_ad'
  | 'instagram_ad'
  | 'tiktok_ad'
  | 'linkedin_post'
  | 'preschool_email'
  | 'preschool_share';

interface ChannelPreset {
  label: string;
  source: string;
  medium: string;
  content: string;
}

/** Links for work that happens outside OmniPost: ads, direct posts and outreach. */
export const TRACKED_CHANNEL_PRESETS: Record<TrackedChannelId, ChannelPreset> = {
  facebook_ad: {
    label: 'Facebook ad',
    source: 'facebook',
    medium: 'paid_social',
    content: 'facebook_ad',
  },
  instagram_ad: {
    label: 'Instagram ad',
    source: 'instagram',
    medium: 'paid_social',
    content: 'instagram_ad',
  },
  tiktok_ad: { label: 'TikTok ad', source: 'tiktok', medium: 'paid_social', content: 'tiktok_ad' },
  linkedin_post: {
    label: 'LinkedIn post made outside OmniPost',
    source: 'linkedin',
    medium: 'social',
    content: 'linkedin_post',
  },
  preschool_email: {
    label: 'Preschool outreach email',
    source: 'email',
    medium: 'email',
    content: 'preschool_email',
  },
  preschool_share: {
    label: 'Preschool share message',
    source: 'whatsapp',
    medium: 'community',
    content: 'preschool_share',
  },
};

export interface TrackedLink {
  url: string;
  source: string;
  medium: string;
  campaign: string;
  content: string;
  token: string;
}

/** Same normalisation as the landing site: lower case, safe characters, bounded length. */
export function sanitizeLinkToken(value: string, maxLength = 64): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, maxLength);
}

/**
 * Deterministic campaign token of exactly 16 lower-case letters and digits, so
 * the same post always carries the same token and the landing app accepts it.
 */
export function campaignLinkToken(campaignId: string, key: string): string {
  const digest = createHash('sha256').update(`${campaignId}\u0000${key}`).digest('hex');
  return `o${digest.slice(0, 15)}`;
}

export function buildTrackedLink(input: {
  tracking: CampaignTracking;
  source: string;
  medium: string;
  content: string;
  token: string;
}): TrackedLink {
  const url = new URL(input.tracking.landingUrl);
  if (url.protocol !== 'https:') {
    throw new Error('Tracked links must use an HTTPS landing URL');
  }
  const source = sanitizeLinkToken(input.source, 40);
  const medium = sanitizeLinkToken(input.medium, 40);
  const campaign = sanitizeLinkToken(input.tracking.utmCampaign, 64);
  const content = sanitizeLinkToken(input.content, 64);
  const token = input.token.toLowerCase();
  if (!isCampaignToken(token)) {
    throw new Error('Campaign token must be 2 to 16 lower-case letters or digits');
  }

  url.searchParams.set('utm_source', source);
  url.searchParams.set('utm_medium', medium);
  url.searchParams.set('utm_campaign', campaign);
  url.searchParams.set('utm_content', content);
  url.searchParams.set('mtk', token);

  return { url: url.toString(), source, medium, campaign, content, token };
}

export function sourceForPlatform(platformId: string): string {
  return PLATFORM_SOURCES[platformId.toLowerCase()] ?? sanitizeLinkToken(platformId, 40);
}

/**
 * Token for one post in one saved campaign version. Keyed by the version's own
 * record id, which is unique across versions and across accounts, because each
 * version gets its own attribution record and the token must be unique.
 */
export function adaptationLinkToken(campaignVersionId: string, variantId: string): string {
  return campaignLinkToken(campaignVersionId, `variant:${variantId}`);
}

/** UTM content for one OmniPost post, as written into its link and attribution record. */
export function adaptationLinkContent(platformId: string, variantId: string): string {
  return sanitizeLinkToken(`${sourceForPlatform(platformId)}_post_${variantId}`, 64);
}

/** The tracked link an OmniPost-published adaptation carries in a campaign version. */
export function adaptationTrackedLink(
  campaign: Pick<Campaign, 'id' | 'tracking'>,
  adaptation: Pick<PlatformAdaptation, 'platformId' | 'variantId'>,
  campaignVersionId: string
): TrackedLink | null {
  if (!campaign.tracking) return null;
  return buildTrackedLink({
    tracking: campaign.tracking,
    source: sourceForPlatform(adaptation.platformId),
    medium: 'social',
    content: adaptationLinkContent(adaptation.platformId, adaptation.variantId),
    token: adaptationLinkToken(campaignVersionId, adaptation.variantId),
  });
}

/** Ready-made links for ads, direct posts and outreach. */
export function channelTrackedLinks(
  campaign: Pick<Campaign, 'id' | 'tracking'>
): Array<TrackedLink & { channel: TrackedChannelId; label: string }> {
  const tracking = campaign.tracking;
  if (!tracking) return [];
  return (Object.entries(TRACKED_CHANNEL_PRESETS) as Array<[TrackedChannelId, ChannelPreset]>).map(
    ([channel, preset]) => ({
      channel,
      label: preset.label,
      ...buildTrackedLink({
        tracking,
        source: preset.source,
        medium: preset.medium,
        content: preset.content,
        token: campaignLinkToken(campaign.id, `channel:${channel}`),
      }),
    })
  );
}

/**
 * Replaces the tracked-link placeholder in approved post text. Text without the
 * placeholder is returned unchanged, so a link is only added where the reviewer
 * saw the placeholder in the approved copy.
 */
export function resolveTrackedLinkPlaceholder(text: string, link: TrackedLink | null): string {
  if (!text.includes(TRACKED_LINK_PLACEHOLDER)) return text;
  if (!link) {
    throw new Error(
      'Post text contains a tracked link placeholder but the campaign has no landing URL'
    );
  }
  return text.split(TRACKED_LINK_PLACEHOLDER).join(link.url);
}
