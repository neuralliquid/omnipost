import { describe, expect, test } from '@jest/globals';
import {
  commercialContentLabel,
  declarationNamesBrandedContentPolicy,
  EMPTY_TIKTOK_POST_DRAFT,
  tikTokDraftProblem,
  tikTokDraftToSettings,
  tikTokMediaKind,
  tikTokPostSettingsSchema,
  tikTokPrivacyChoices,
  type TikTokCreatorSummary,
  type TikTokPostDraft,
} from '../../lib/platforms/tiktok/post-settings';

const creator: TikTokCreatorSummary = {
  nickname: 'Yolandi',
  username: 'yolandi',
  privacyLevelOptions: ['PUBLIC_TO_EVERYONE', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY', 'SOMETHING_NEW'],
  commentDisabled: false,
  duetDisabled: true,
  stitchDisabled: false,
  maxVideoPostDurationSec: 60,
};

const draft = (updates: Partial<TikTokPostDraft> = {}): TikTokPostDraft => ({
  ...EMPTY_TIKTOK_POST_DRAFT,
  ...updates,
});

describe('TikTok post settings', () => {
  test('starts with no privacy chosen and every interaction off', () => {
    expect(EMPTY_TIKTOK_POST_DRAFT).toEqual({
      privacyLevel: '',
      allowComment: false,
      allowDuet: false,
      allowStitch: false,
      commercialContent: { enabled: false, yourBrand: false, brandedContent: false },
    });
  });

  test('offers only the account’s privacy levels, and only Only me before the audit', () => {
    expect(tikTokPrivacyChoices(creator, false, draft())).toEqual([
      expect.objectContaining({ value: 'PUBLIC_TO_EVERYONE', label: 'Everyone', disabled: true }),
      expect.objectContaining({ value: 'FOLLOWER_OF_CREATOR', label: 'Followers', disabled: true }),
      expect.objectContaining({ value: 'SELF_ONLY', label: 'Only me', disabled: false }),
    ]);
    expect(tikTokPrivacyChoices(creator, true, draft()).every(choice => !choice.disabled)).toBe(
      true
    );
  });

  test('turns off Only me for branded content', () => {
    const branded = draft({
      commercialContent: { enabled: true, yourBrand: false, brandedContent: true },
    });
    const selfOnly = tikTokPrivacyChoices(creator, true, branded).find(
      choice => choice.value === 'SELF_ONLY'
    );
    expect(selfOnly).toMatchObject({ disabled: true, note: 'branded content can’t be private' });
  });

  test('explains what still stops the post', () => {
    const context = { creator, audited: true, mediaKind: 'video' as const };
    expect(tikTokDraftProblem(draft(), context)).toBe('Choose who can see this post.');
    expect(
      tikTokDraftProblem(
        draft({
          privacyLevel: 'PUBLIC_TO_EVERYONE',
          commercialContent: { enabled: true, yourBrand: false, brandedContent: false },
        }),
        context
      )
    ).toBe('You need to indicate if your content promotes yourself, a third party, or both.');
    expect(
      tikTokDraftProblem(draft({ privacyLevel: 'PUBLIC_TO_EVERYONE' }), {
        ...context,
        audited: false,
      })
    ).toBe('Until TikTok approves OmniPost, posts can only be private (Only me).');
    expect(tikTokDraftProblem(draft({ privacyLevel: 'MUTUAL_FOLLOW_FRIENDS' }), context)).toContain(
      'no longer offers'
    );
    expect(
      tikTokDraftProblem(draft({ privacyLevel: 'PUBLIC_TO_EVERYONE' }), {
        ...context,
        videoDurationSec: 75.2,
      })
    ).toBe(
      'This video is 76 seconds long, and your TikTok account can post videos up to 60 seconds.'
    );
    expect(
      tikTokDraftProblem(draft({ privacyLevel: 'PUBLIC_TO_EVERYONE' }), {
        ...context,
        videoDurationSec: 59,
      })
    ).toBeNull();
    expect(tikTokDraftProblem(draft({ privacyLevel: 'PUBLIC_TO_EVERYONE' }), context)).toBe(
      'Checking the video’s length…'
    );
    expect(
      tikTokDraftProblem(draft({ privacyLevel: 'PUBLIC_TO_EVERYONE' }), {
        ...context,
        videoDurationSec: null,
      })
    ).toContain('couldn’t read this video’s length');
    expect(
      tikTokDraftProblem(draft({ privacyLevel: 'PUBLIC_TO_EVERYONE' }), {
        ...context,
        mediaKind: 'photo',
      })
    ).toBeNull();
    // The length is still read when TikTok gives no limit.
    const noLimit = { ...context, creator: { ...creator, maxVideoPostDurationSec: undefined } };
    expect(tikTokDraftProblem(draft({ privacyLevel: 'PUBLIC_TO_EVERYONE' }), noLimit)).toBe(
      'Checking the video’s length…'
    );
    expect(
      tikTokDraftProblem(draft({ privacyLevel: 'PUBLIC_TO_EVERYONE' }), {
        ...noLimit,
        videoDurationSec: 900,
      })
    ).toBeNull();
  });

  test('sends interactions the account turned off, or photo posts lack, as off', () => {
    const settings = tikTokDraftToSettings(
      draft({
        privacyLevel: 'SELF_ONLY',
        allowComment: true,
        allowDuet: true,
        allowStitch: true,
        commercialContent: { enabled: false, yourBrand: true, brandedContent: false },
      }),
      { creator, mediaKind: 'video' }
    );
    expect(settings).toEqual({
      privacyLevel: 'SELF_ONLY',
      allowComment: true,
      allowDuet: false,
      allowStitch: true,
      commercialContent: { enabled: false, yourBrand: false, brandedContent: false },
      consented: true,
    });
    expect(tikTokPostSettingsSchema.safeParse(settings).success).toBe(true);
    expect(
      tikTokDraftToSettings(draft({ privacyLevel: 'SELF_ONLY', allowStitch: true }), {
        creator,
        mediaKind: 'photo',
      }).allowStitch
    ).toBe(false);
  });

  test('labels commercial content and names the right policies', () => {
    const off = { enabled: false, yourBrand: false, brandedContent: false };
    const yours = { enabled: true, yourBrand: true, brandedContent: false };
    const both = { enabled: true, yourBrand: true, brandedContent: true };
    expect(commercialContentLabel(off)).toBeNull();
    expect(commercialContentLabel(yours)).toContain('Promotional content');
    expect(commercialContentLabel(both)).toContain('Paid partnership');
    expect(declarationNamesBrandedContentPolicy(yours)).toBe(false);
    expect(declarationNamesBrandedContentPolicy(both)).toBe(true);
  });

  test('tells video posts from photo posts', () => {
    expect(tikTokMediaKind(undefined)).toBeNull();
    expect(tikTokMediaKind(['/media/uploads/a.mp4'])).toBe('video');
    expect(tikTokMediaKind(['https://cdn.example/a.jpeg', 'https://cdn.example/b.webp'])).toBe(
      'photo'
    );
  });
});
