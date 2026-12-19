const mockClient = {
  campaign: { findFirst: jest.fn() },
  campaignVersion: { findUnique: jest.fn() },
  campaignApproval: { findFirst: jest.fn() },
  attributionLink: { findUnique: jest.fn(), create: jest.fn() },
};

jest.mock('@/lib/db/prisma', () => ({
  __esModule: true,
  get default() {
    return mockClient;
  },
}));

import { campaignContentHash } from '@/lib/campaigns/contracts';
import { assertApprovedForQueue } from '@/lib/campaigns/repository';
import { adaptationLinkToken, TRACKED_LINK_PLACEHOLDER } from '@/lib/campaigns/tracked-links';
import { omnipostXCampaignSeed } from '@/lib/seed/omnipost-x-campaign';
import type { Campaign } from '@/types/campaign';

function campaignWithLink(): Campaign {
  const [first] = omnipostXCampaignSeed.contentItems;
  const content = {
    ...first,
    adaptations: [{ ...first.adaptations[0], content: `Try it: ${TRACKED_LINK_PLACEHOLDER}` }],
  };
  return {
    ...omnipostXCampaignSeed,
    tracking: { landingUrl: 'https://example.com/start', utmCampaign: 'home_2027q1' },
    contentItems: [content],
  };
}

describe('queueing a post with a tracked link', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    const snapshot = campaignWithLink();
    const content = snapshot.contentItems[0];
    mockClient.campaign.findFirst.mockResolvedValue({ id: 'campaign-row-1', currentVersion: 2 });
    mockClient.campaignVersion.findUnique.mockResolvedValue({
      id: 'version-row-2',
      version: 2,
      snapshot: JSON.stringify(snapshot),
    });
    mockClient.campaignApproval.findFirst.mockResolvedValue({
      state: 'approved',
      contentHash: campaignContentHash(content),
    });
    mockClient.attributionLink.findUnique.mockResolvedValue(null);
    mockClient.attributionLink.create.mockResolvedValue({});
  });

  async function queue() {
    const content = campaignWithLink().contentItems[0];
    return assertApprovedForQueue({
      userId: 'user-1',
      campaignId: omnipostXCampaignSeed.id,
      version: 2,
      contentId: content.id,
      variantId: content.adaptations[0].variantId,
      platformId: 'twitter',
      contentHash: campaignContentHash(content),
    });
  }

  it('records the same 16-character token that the post link carries', async () => {
    const result = await queue();
    const variantId = campaignWithLink().contentItems[0].adaptations[0].variantId;
    const token = adaptationLinkToken('version-row-2', variantId);

    expect(new URL(result.content.text.replace('Try it: ', '')).searchParams.get('mtk')).toBe(
      token
    );
    expect(mockClient.attributionLink.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        campaignId: 'campaign-row-1',
        campaignVersionId: 'version-row-2',
        variantId,
        platformId: 'twitter',
        trackingToken: token,
        utmId: 'utm_home_2027q1',
        utmSource: 'x',
        utmMedium: 'social',
        utmCampaign: 'home_2027q1',
      }),
    });
  });

  it('reuses the record when the post is queued again', async () => {
    mockClient.attributionLink.findUnique.mockResolvedValue({ id: 'link-1' });
    await queue();
    expect(mockClient.attributionLink.create).not.toHaveBeenCalled();
  });

  it('accepts a record made by a request that raced it', async () => {
    mockClient.attributionLink.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'link-1' });
    mockClient.attributionLink.create.mockRejectedValue(
      Object.assign(new Error('unique'), { code: 'P2002' })
    );
    await expect(queue()).resolves.toBeDefined();
  });
});
