import { describe, expect, test } from '@jest/globals';
import { shownPostCounts } from '../../lib/campaigns/post-counts';
import {
  type CampaignContent,
  createEmptyMetrics,
  type PlatformAdaptation,
  type PostStatus,
} from '../../types/campaign';

function item(...statuses: PostStatus[]): CampaignContent {
  return {
    id: 'content-1',
    type: 'standalone',
    title: 'Post',
    body: '',
    adaptations: statuses.map(
      (status, index): PlatformAdaptation => ({
        variantId: `variant-${index}`,
        platformId: 'linkedin',
        platformName: 'LinkedIn',
        content: 'Text',
        status,
      })
    ),
    createdAt: '2027-01-01T00:00:00.000Z',
    updatedAt: '2027-01-01T00:00:00.000Z',
  };
}

describe('shownPostCounts', () => {
  test('counts the posts by status even when the saved metrics say zero', () => {
    expect(
      shownPostCounts({
        contentItems: [item('pending', 'scheduled', 'published'), item('failed')],
        metrics: createEmptyMetrics(),
      })
    ).toEqual({ totalPosts: 4, publishedPosts: 1, scheduledPosts: 1, failedPosts: 1 });
  });

  test('keeps the saved numbers for a campaign with no posts in it', () => {
    const metrics = { ...createEmptyMetrics(), totalPosts: 90 };
    expect(shownPostCounts({ contentItems: [item()], metrics }).totalPosts).toBe(90);
  });
});
