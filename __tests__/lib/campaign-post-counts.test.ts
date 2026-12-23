import { describe, expect, test } from '@jest/globals';
import { countCampaignPosts } from '../../lib/campaigns/post-counts';
import {
  type CampaignContent,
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

describe('countCampaignPosts', () => {
  test('counts every platform version by status', () => {
    expect(countCampaignPosts([item('pending', 'scheduled', 'published'), item('failed')])).toEqual(
      { totalPosts: 4, publishedPosts: 1, scheduledPosts: 1, failedPosts: 1 }
    );
  });

  test('is zero once the last post is gone, with only texts like outreach left', () => {
    expect(countCampaignPosts([item()]).totalPosts).toBe(0);
  });
});
