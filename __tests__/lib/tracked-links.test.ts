import {
  adaptationLinkContent,
  adaptationLinkToken,
  adaptationTrackedLink,
  buildTrackedLink,
  campaignLinkToken,
  channelTrackedLinks,
  resolveTrackedLinkPlaceholder,
  sanitizeLinkToken,
  sourceForPlatform,
  TRACKED_LINK_PLACEHOLDER,
} from '@/lib/campaigns/tracked-links';

const tracking = {
  landingUrl: 'https://example.com/start?ref=home',
  utmCampaign: 'home_marketing_2027q1',
};

describe('tracked links', () => {
  it('makes a 16-character campaign token of lower-case letters and digits', () => {
    const token = campaignLinkToken('campaign-1', 'channel:facebook_ad');
    expect(token).toMatch(/^[a-z0-9]{16}$/);
    expect(campaignLinkToken('campaign-1', 'channel:facebook_ad')).toBe(token);
    expect(campaignLinkToken('campaign-1', 'channel:tiktok_ad')).not.toBe(token);
    expect(campaignLinkToken('campaign-2', 'channel:facebook_ad')).not.toBe(token);
  });

  it('gives each saved version of a post its own token in the shared format', () => {
    const first = adaptationLinkToken('version-row-1', 'v1');
    expect(first).toMatch(/^[a-z0-9]{16}$/);
    expect(adaptationLinkToken('version-row-1', 'v1')).toBe(first);
    expect(adaptationLinkToken('version-row-2', 'v1')).not.toBe(first);
    expect(adaptationLinkToken('version-row-1', 'v2')).not.toBe(first);
    expect(adaptationLinkContent('LinkedIn', 'Variant A')).toBe('linkedin_post_variant_a');
  });

  it('normalises values the same way as the landing site', () => {
    expect(sanitizeLinkToken('  Home Marketing / Q1  ')).toBe('home_marketing_q1');
    expect(sanitizeLinkToken('a'.repeat(80))).toHaveLength(64);
  });

  it('keeps existing query parameters and adds UTM values and the token', () => {
    const link = buildTrackedLink({
      tracking,
      source: 'facebook',
      medium: 'paid_social',
      content: 'facebook_ad',
      token: 'abc123',
    });
    const url = new URL(link.url);
    expect(url.origin + url.pathname).toBe('https://example.com/start');
    expect(url.searchParams.get('ref')).toBe('home');
    expect(url.searchParams.get('utm_source')).toBe('facebook');
    expect(url.searchParams.get('utm_medium')).toBe('paid_social');
    expect(url.searchParams.get('utm_campaign')).toBe('home_marketing_2027q1');
    expect(url.searchParams.get('utm_content')).toBe('facebook_ad');
    expect(url.searchParams.get('mtk')).toBe('abc123');
  });

  it('refuses a landing URL that is not HTTPS', () => {
    expect(() =>
      buildTrackedLink({
        tracking: { ...tracking, landingUrl: 'http://example.com' },
        source: 'facebook',
        medium: 'social',
        content: 'x',
        token: 'abc123',
      })
    ).toThrow('HTTPS');
  });

  it('refuses a token the landing app would drop', () => {
    expect(() =>
      buildTrackedLink({
        tracking,
        source: 'facebook',
        medium: 'social',
        content: 'x',
        token: 'm26q2_fb_ad_x',
      })
    ).toThrow('Campaign token');
  });

  it('maps OmniPost platform ids to UTM sources', () => {
    expect(sourceForPlatform('twitter')).toBe('x');
    expect(sourceForPlatform('LinkedIn')).toBe('linkedin');
    expect(sourceForPlatform('New Network')).toBe('new_network');
  });

  it('gives each published post its own link', () => {
    const campaign = { id: 'campaign-1', tracking };
    const link = adaptationTrackedLink(
      campaign,
      { platformId: 'linkedin', variantId: 'v1' },
      'version-row-1'
    );
    expect(link).not.toBeNull();
    const url = new URL(link!.url);
    expect(url.searchParams.get('utm_source')).toBe('linkedin');
    expect(url.searchParams.get('utm_medium')).toBe('social');
    expect(url.searchParams.get('utm_content')).toBe('linkedin_post_v1');
    expect(url.searchParams.get('mtk')).toBe(adaptationLinkToken('version-row-1', 'v1'));
    expect(
      adaptationTrackedLink(
        { id: 'campaign-1' },
        { platformId: 'x', variantId: 'v1' },
        'version-row-1'
      )
    ).toBe(null);
  });

  it('lists links for ads and outreach with distinct tokens', () => {
    const links = channelTrackedLinks({ id: 'campaign-1', tracking });
    expect(links.map(link => link.channel)).toEqual([
      'facebook_ad',
      'instagram_ad',
      'tiktok_ad',
      'linkedin_post',
      'preschool_email',
      'preschool_share',
    ]);
    expect(new Set(links.map(link => link.token)).size).toBe(links.length);
    const tiktok = links.find(link => link.channel === 'tiktok_ad');
    expect(new URL(tiktok!.url).searchParams.get('utm_medium')).toBe('paid_social');
    expect(channelTrackedLinks({ id: 'campaign-1' })).toEqual([]);
  });

  it('replaces the placeholder only where the approved text has one', () => {
    const link = adaptationTrackedLink(
      { id: 'campaign-1', tracking },
      { platformId: 'twitter', variantId: 'v2' },
      'version-row-1'
    );
    expect(resolveTrackedLinkPlaceholder('No link here', link)).toBe('No link here');
    expect(resolveTrackedLinkPlaceholder(`Try it: ${TRACKED_LINK_PLACEHOLDER}`, link)).toBe(
      `Try it: ${link!.url}`
    );
    expect(() => resolveTrackedLinkPlaceholder(`Try ${TRACKED_LINK_PLACEHOLDER}`, null)).toThrow(
      'no landing URL'
    );
  });
});
