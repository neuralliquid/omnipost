import type { Campaign, CampaignContent, CampaignMetrics } from '@/types/campaign';

export type CampaignPostCounts = Pick<
  CampaignMetrics,
  'totalPosts' | 'publishedPosts' | 'scheduledPosts' | 'failedPosts'
>;

/** Counts a campaign's platform posts by status. Each platform version is one post. */
export function countCampaignPosts(contentItems: readonly CampaignContent[]): CampaignPostCounts {
  const counts: CampaignPostCounts = {
    totalPosts: 0,
    publishedPosts: 0,
    scheduledPosts: 0,
    failedPosts: 0,
  };
  for (const { status } of contentItems.flatMap(item => item.adaptations)) {
    counts.totalPosts += 1;
    if (status === 'published') counts.publishedPosts += 1;
    if (status === 'scheduled') counts.scheduledPosts += 1;
    if (status === 'failed') counts.failedPosts += 1;
  }
  return counts;
}

/**
 * The counts to show for a campaign. The saved metrics are not updated when posts
 * are added or scheduled, so they count only for a campaign that has no posts here.
 */
export function shownPostCounts(
  campaign: Pick<Campaign, 'contentItems' | 'metrics'>
): CampaignPostCounts {
  const counts = countCampaignPosts(campaign.contentItems);
  return counts.totalPosts > 0 ? counts : campaign.metrics;
}
