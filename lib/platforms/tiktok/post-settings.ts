/**
 * TikTok post settings the person chooses on the post screen.
 *
 * TikTok's Content Sharing Guidelines require the person posting to choose the
 * privacy level (no default), turn each interaction on themselves, say whether the
 * post is commercial content, and agree to TikTok's Music Usage Confirmation (and,
 * for branded content, its Branded Content Policy) before anything is sent.
 * OmniPost stores those choices with the scheduled job and sends exactly them.
 *
 * Safe to import from client components: no Node APIs.
 */

import { z } from 'zod';

export const TIKTOK_PRIVACY_LEVEL_VALUES = [
  'PUBLIC_TO_EVERYONE',
  'MUTUAL_FOLLOW_FRIENDS',
  'FOLLOWER_OF_CREATOR',
  'SELF_ONLY',
] as const;

export const TIKTOK_PRIVACY_LABELS: Record<(typeof TIKTOK_PRIVACY_LEVEL_VALUES)[number], string> = {
  PUBLIC_TO_EVERYONE: 'Everyone',
  MUTUAL_FOLLOW_FRIENDS: 'Friends',
  FOLLOWER_OF_CREATOR: 'Followers',
  SELF_ONLY: 'Only me',
};

export const TIKTOK_MUSIC_USAGE_URL =
  'https://www.tiktok.com/legal/page/global/music-usage-confirmation/en';
export const TIKTOK_BRANDED_CONTENT_POLICY_URL =
  'https://www.tiktok.com/legal/page/global/bc-policy/en';

export const tikTokPostSettingsSchema = z
  .object({
    privacyLevel: z.enum(TIKTOK_PRIVACY_LEVEL_VALUES),
    allowComment: z.boolean(),
    allowDuet: z.boolean(),
    allowStitch: z.boolean(),
    commercialContent: z.object({
      enabled: z.boolean(),
      yourBrand: z.boolean(),
      brandedContent: z.boolean(),
    }),
    /** The person agreed to the declaration shown above the button. */
    consented: z.literal(true),
  })
  .strict()
  .superRefine((value, context) => {
    const { enabled, yourBrand, brandedContent } = value.commercialContent;
    if (enabled && !yourBrand && !brandedContent) {
      context.addIssue({
        code: 'custom',
        path: ['commercialContent'],
        message: 'Say whether the post promotes your own brand, a third party, or both.',
      });
    }
    if (enabled && brandedContent && value.privacyLevel === 'SELF_ONLY') {
      context.addIssue({
        code: 'custom',
        path: ['privacyLevel'],
        message: 'Branded content can’t be private.',
      });
    }
  });

export type TikTokPostSettings = z.infer<typeof tikTokPostSettingsSchema>;

/** What the creator_info endpoint says about the connected account. */
export interface TikTokCreatorSummary {
  nickname: string;
  username?: string;
  avatarUrl?: string;
  privacyLevelOptions: string[];
  commentDisabled: boolean;
  duetDisabled: boolean;
  stitchDisabled: boolean;
  maxVideoPostDurationSec?: number;
}

export function isBrandedContent(settings: Pick<TikTokPostSettings, 'commercialContent'>): boolean {
  return settings.commercialContent.enabled && settings.commercialContent.brandedContent;
}

/** The label TikTok will put on the post, or null when it isn't commercial content. */
export function commercialContentLabel(
  commercial: TikTokPostSettings['commercialContent']
): string | null {
  if (!commercial.enabled) return null;
  if (commercial.brandedContent) return 'Your photo/video will be labeled as ‘Paid partnership’';
  if (commercial.yourBrand) return 'Your photo/video will be labeled as ‘Promotional content’';
  return null;
}

/** Whether the declaration names the Branded Content Policy as well as the Music Usage Confirmation. */
export function declarationNamesBrandedContentPolicy(
  commercial: TikTokPostSettings['commercialContent']
): boolean {
  return commercial.enabled && commercial.brandedContent;
}

export type TikTokPrivacyLevelValue = (typeof TIKTOK_PRIVACY_LEVEL_VALUES)[number];

function isPrivacyLevelValue(value: string): value is TikTokPrivacyLevelValue {
  return (TIKTOK_PRIVACY_LEVEL_VALUES as readonly string[]).includes(value);
}

/** The post screen's working copy: privacy starts unchosen and every interaction off. */
export interface TikTokPostDraft {
  privacyLevel: TikTokPrivacyLevelValue | '';
  allowComment: boolean;
  allowDuet: boolean;
  allowStitch: boolean;
  commercialContent: TikTokPostSettings['commercialContent'];
}

export const EMPTY_TIKTOK_POST_DRAFT: TikTokPostDraft = {
  privacyLevel: '',
  allowComment: false,
  allowDuet: false,
  allowStitch: false,
  commercialContent: { enabled: false, yourBrand: false, brandedContent: false },
};

export interface TikTokPrivacyChoice {
  value: TikTokPrivacyLevelValue;
  label: string;
  disabled: boolean;
  note?: string;
}

/**
 * The privacy levels to show in the dropdown, in the order the account offers
 * them. Until TikTok audits the app only "Only me" can be picked, and branded
 * content can't be private.
 */
export function tikTokPrivacyChoices(
  creator: Pick<TikTokCreatorSummary, 'privacyLevelOptions'>,
  audited: boolean,
  draft: Pick<TikTokPostDraft, 'commercialContent'>
): TikTokPrivacyChoice[] {
  const branded = isBrandedContent(draft);
  return creator.privacyLevelOptions.filter(isPrivacyLevelValue).map(value => {
    if (!audited && value !== 'SELF_ONLY') {
      return {
        value,
        label: TIKTOK_PRIVACY_LABELS[value],
        disabled: true,
        note: 'available once TikTok approves OmniPost',
      };
    }
    if (branded && value === 'SELF_ONLY') {
      return {
        value,
        label: TIKTOK_PRIVACY_LABELS[value],
        disabled: true,
        note: 'branded content can’t be private',
      };
    }
    return { value, label: TIKTOK_PRIVACY_LABELS[value], disabled: false };
  });
}

export interface TikTokDraftContext {
  creator: TikTokCreatorSummary;
  audited: boolean;
  mediaKind: 'video' | 'photo' | null;
  /**
   * Length of the attached video in seconds once the browser has read it, null
   * when the browser couldn't read it, undefined while it is still reading.
   */
  videoDurationSec?: number | null;
}

/**
 * Why the post can't be scheduled yet, in words for the person, or null when it
 * can. The schedule button stays disabled and shows this on hover.
 */
export function tikTokDraftProblem(
  draft: TikTokPostDraft,
  context: TikTokDraftContext
): string | null {
  const { enabled, yourBrand, brandedContent } = draft.commercialContent;
  if (enabled && !yourBrand && !brandedContent) {
    return 'You need to indicate if your content promotes yourself, a third party, or both.';
  }
  if (!draft.privacyLevel) return 'Choose who can see this post.';
  const choice = tikTokPrivacyChoices(context.creator, context.audited, draft).find(
    item => item.value === draft.privacyLevel
  );
  if (!choice) return 'Your TikTok account no longer offers that privacy setting. Choose another.';
  if (choice.disabled) {
    return isBrandedContent(draft)
      ? 'Branded content can’t be private. Choose who can see this post.'
      : 'Until TikTok approves OmniPost, posts can only be private (Only me).';
  }
  const max = context.creator.maxVideoPostDurationSec;
  if (context.mediaKind === 'video' && max !== undefined) {
    // The length has to be known before the post can go, so an over-long video is caught here.
    if (context.videoDurationSec === undefined) return 'Checking the video’s length…';
    if (context.videoDurationSec === null) {
      return 'OmniPost couldn’t read this video’s length. Upload it again as an MP4, MOV or WebM file.';
    }
    if (context.videoDurationSec > max) {
      return `This video is ${Math.ceil(context.videoDurationSec)} seconds long, and your TikTok account can post videos up to ${max} seconds.`;
    }
  }
  return null;
}

/**
 * The settings to send once tikTokDraftProblem has returned null. Interactions the
 * account has turned off, or that don't apply to photo posts, are sent as off.
 */
export function tikTokDraftToSettings(
  draft: TikTokPostDraft,
  context: Pick<TikTokDraftContext, 'creator' | 'mediaKind'>
): TikTokPostSettings {
  if (!draft.privacyLevel) throw new Error('Choose who can see this post.');
  const video = context.mediaKind === 'video';
  const commercial = draft.commercialContent;
  return {
    privacyLevel: draft.privacyLevel,
    allowComment: draft.allowComment && !context.creator.commentDisabled,
    allowDuet: video && draft.allowDuet && !context.creator.duetDisabled,
    allowStitch: video && draft.allowStitch && !context.creator.stitchDisabled,
    commercialContent: commercial.enabled
      ? { ...commercial }
      : { enabled: false, yourBrand: false, brandedContent: false },
    consented: true,
  };
}

const VIDEO_PATH = /\.(mp4|mov|webm)$/i;

/** Whether the attached media makes a video post, a photo post, or nothing yet. */
export function tikTokMediaKind(
  mediaUrls: readonly string[] | undefined
): 'video' | 'photo' | null {
  const urls = (mediaUrls ?? []).filter(Boolean);
  if (urls.length === 0) return null;
  return urls.some(url => {
    try {
      return VIDEO_PATH.test(new URL(url, 'https://omnipost.invalid').pathname);
    } catch {
      return false;
    }
  })
    ? 'video'
    : 'photo';
}
