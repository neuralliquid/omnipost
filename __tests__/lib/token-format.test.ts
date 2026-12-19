import { isAcceptedCampaignToken, isCampaignToken } from '@/lib/campaigns/token-format';
import { analyticsPropertiesSchema } from '@/lib/analytics/contracts';

describe('campaign token format', () => {
  it('accepts 2 to 16 lower-case letters or digits, the shape the landing site keeps', () => {
    expect(isCampaignToken('o1a2b3c4d5e6f7a8')).toBe(true);
    expect(isCampaignToken('ab')).toBe(true);
    expect(isCampaignToken('a')).toBe(false);
    expect(isCampaignToken('o1a2b3c4d5e6f7a8b')).toBe(false);
    expect(isCampaignToken('m26q1_fb_ad')).toBe(false);
    expect(isCampaignToken('ABCDEF')).toBe(false);
    expect(isCampaignToken(undefined)).toBe(false);
  });

  it('still counts legacy mtk_ tokens so existing records keep their results', () => {
    expect(isAcceptedCampaignToken('mtk_omnipost_x_001')).toBe(true);
    expect(isAcceptedCampaignToken('o1a2b3c4d5e6f7a8')).toBe(true);
    expect(isAcceptedCampaignToken('m26q1_fb_ad')).toBe(false);
    expect(isAcceptedCampaignToken(`mtk_${'a'.repeat(125)}`)).toBe(false);
  });

  it('lets analytics events carry either format', () => {
    expect(analyticsPropertiesSchema.safeParse({ campaignToken: 'o1a2b3c4d5e6f7a8' }).success).toBe(
      true
    );
    expect(analyticsPropertiesSchema.safeParse({ campaignToken: 'mtk_campaign_1' }).success).toBe(
      true
    );
    expect(analyticsPropertiesSchema.safeParse({ campaignToken: 'bad token' }).success).toBe(false);
  });
});
