import { describe, expect, test } from '@jest/globals';
import { adaptationWarnings } from '@/lib/campaigns/post-warnings';
import type { Campaign, PlatformAdaptation } from '@/types/campaign';

function adaptation(overrides: Partial<PlatformAdaptation>): PlatformAdaptation {
  return {
    platformId: 'linkedin',
    platformName: 'LinkedIn',
    variantId: 'v1',
    content: 'Read with us',
    status: 'draft',
    ...overrides,
  } as PlatformAdaptation;
}

const tracked = {
  tracking: { landingUrl: 'https://example.org', utmCampaign: 'spring' },
} as Campaign;
const untracked = {} as Campaign;

describe('adaptationWarnings', () => {
  test('allows the tracked link placeholder when the campaign has tracking', () => {
    const post = adaptation({ content: 'Start here {{tracked_link}}' });
    expect(adaptationWarnings(tracked, post)).toEqual([]);
    expect(adaptationWarnings(untracked, post)).toHaveLength(1);
  });

  test('warns about TikTok media it cannot publish', () => {
    const tiktok = (mediaUrls: string[]) =>
      adaptationWarnings(
        tracked,
        adaptation({ platformId: 'tiktok', platformName: 'TikTok', mediaUrls })
      );
    expect(tiktok(['https://cdn.example/a.png'])[0]).toContain('not PNG');
    expect(tiktok(['https://cdn.example/a.mp4', 'https://cdn.example/b.mp4'])[0]).toContain(
      'either one video'
    );
    expect(tiktok(['https://cdn.example/a.mp4', 'https://cdn.example/b.jpg'])[0]).toContain(
      'either one video'
    );
    expect(tiktok(['https://cdn.example/a.jpg', 'https://cdn.example/b.webp'])).toEqual([]);
    expect(tiktok(['https://cdn.example/a.mp4'])).toEqual([]);
  });

  test('warns when a Facebook video comes with other items', () => {
    const facebook = (mediaUrls: string[]) =>
      adaptationWarnings(
        tracked,
        adaptation({ platformId: 'facebook', platformName: 'Facebook', mediaUrls })
      );
    expect(facebook(['https://cdn.example/a.mp4', 'https://cdn.example/b.jpg'])).toHaveLength(1);
    expect(facebook(['https://cdn.example/a.mp4'])).toEqual([]);
    expect(facebook(['https://cdn.example/a.jpg', 'https://cdn.example/b.jpg'])).toEqual([]);
  });
});
