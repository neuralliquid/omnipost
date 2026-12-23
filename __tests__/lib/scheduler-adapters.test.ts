import { afterEach, describe, expect, jest, test } from '@jest/globals';
import {
  FacebookAdapter,
  getAdapter,
  getXWeightedLength,
  InstagramAdapter,
  PinterestSandboxAdapter,
  TikTokAdapter,
  TwitterAdapter,
} from '../../lib/scheduler/adapters';
import type { PinterestSandboxClient } from '@/lib/platforms/pinterest/sandbox';
import { platformConfigurations, platforms } from '../../lib/config/platforms';

const originalNodeEnv = process.env.NODE_ENV;
const originalTwitterApiUrl = platformConfigurations.twitter.apiUrl;
const originalFetch = global.fetch;

function setNodeEnv(value: typeof process.env.NODE_ENV): void {
  Object.defineProperty(process.env, 'NODE_ENV', {
    value,
    configurable: true,
    writable: true,
  });
}

describe('Scheduler platform adapters', () => {
  afterEach(() => {
    setNodeEnv(originalNodeEnv);
    platformConfigurations.twitter.apiUrl = originalTwitterApiUrl;
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  test('registers TikTok with media publish constraints', () => {
    const adapter = getAdapter('tiktok');

    expect(adapter).toBeDefined();
    expect(adapter?.getMaxLength()).toBe(2200);
    expect(
      adapter?.validateContent({
        text: 'Short video caption',
      })
    ).toEqual(
      expect.objectContaining({
        valid: false,
        errors: expect.arrayContaining(['TikTok posts require a video or photos']),
      })
    );
    expect(
      adapter?.validateContent({
        text: 'Short video caption',
        mediaUrls: ['https://cdn.example.com/video.mp4'],
      })
    ).toEqual(
      expect.objectContaining({
        valid: true,
      })
    );
  });

  test('production Meta and TikTok adapters need the account owner', async () => {
    setNodeEnv('production');

    await expect(getAdapter('facebook')?.publish({ text: 'No owner' })).rejects.toThrow(
      'Facebook account owner is required'
    );
    await expect(
      getAdapter('tiktok')?.publish({
        text: 'No owner',
        mediaUrls: ['https://cdn.example.com/video.mp4'],
      })
    ).rejects.toThrow('TikTok account owner is required');
  });

  test('production Meta and TikTok adapters publish for the job owner', async () => {
    setNodeEnv('production');
    const result = { id: 'post-1', url: 'https://example.com/post-1' };
    const publishFacebook = jest.fn<NonNullable<ConstructorParameters<typeof FacebookAdapter>[0]>>(
      async () => result
    );
    const publishInstagram = jest.fn<
      NonNullable<ConstructorParameters<typeof InstagramAdapter>[0]>
    >(async () => result);
    const publishTikTok = jest.fn<NonNullable<ConstructorParameters<typeof TikTokAdapter>[0]>>(
      async () => result
    );
    const content = {
      text: 'Story time',
      mediaUrls: ['https://cdn.example.com/clip.mp4'],
    };

    await expect(
      new FacebookAdapter(publishFacebook).publish(content, {
        userId: 'user-1',
        targetAccountId: 'page-1',
      })
    ).resolves.toBe(result);
    await expect(
      new InstagramAdapter(publishInstagram).publish(content, { userId: 'user-1' })
    ).resolves.toBe(result);
    await expect(
      new TikTokAdapter(publishTikTok).publish(content, {
        userId: 'user-1',
        targetAccountId: 'open-id-1',
      })
    ).resolves.toBe(result);
    expect(publishFacebook).toHaveBeenCalledWith('user-1', content, {}, 'page-1');
    expect(publishInstagram).toHaveBeenCalledWith('user-1', content, {}, undefined);
    // Each publisher checks the account against the one the job was scheduled for.
    expect(publishTikTok).toHaveBeenCalledWith('user-1', content, {}, 'open-id-1');
  });

  test('Instagram and TikTok validate media before scheduling', () => {
    const instagram = new InstagramAdapter();
    const tiktok = new TikTokAdapter();

    expect(instagram.validateContent({ text: 'No media' })).toMatchObject({
      valid: false,
      errors: ['Instagram posts require at least one image or video'],
    });
    expect(
      instagram.validateContent({
        text: 'Too many',
        mediaUrls: Array.from({ length: 11 }, (_, i) => `https://cdn.example.com/${i}.jpg`),
      })
    ).toMatchObject({ valid: false });
    expect(
      tiktok.validateContent({ text: 'PNG photo', mediaUrls: ['https://cdn.example.com/a.png'] })
    ).toMatchObject({
      valid: false,
      errors: [expect.stringContaining('not PNG')],
    });
    expect(
      tiktok.validateContent({ text: 'Photos', mediaUrls: ['https://cdn.example.com/a.jpg'] })
    ).toMatchObject({ valid: true });
  });

  test('provider-gated platforms are marked as coming soon', () => {
    const comingSoonSlugs = platforms
      .filter(platform => platform.comingSoon)
      .map(platform => platform.slug)
      .sort();

    expect(comingSoonSlugs).toEqual(['custom-channel', 'pinterest']);
  });

  test('Pinterest Sandbox requires media and retains sandbox evidence', async () => {
    const createPin = jest.fn(async () => ({ id: 'pin-123' }));
    const adapter = new PinterestSandboxAdapter({ createPin } as unknown as PinterestSandboxClient);

    expect(adapter.validateContent({ text: 'Image-free Pin' })).toMatchObject({
      valid: false,
      errors: expect.arrayContaining(['Pinterest Sandbox posts require an image URL']),
    });

    await expect(
      adapter.publish({
        text: 'Sandbox-only Pin',
        mediaUrls: ['https://cdn.example.com/test.png'],
        hashtags: ['OmniPost'],
      })
    ).resolves.toEqual(
      expect.objectContaining({
        id: 'pin-123',
        url: 'https://www.pinterest.com/pin/pin-123/',
        platformData: { id: 'pin-123', environment: 'sandbox' },
      })
    );
    expect(createPin).toHaveBeenCalledWith({
      title: 'Sandbox-only Pin',
      description: 'Sandbox-only Pin\n\n#OmniPost',
      imageUrl: 'https://cdn.example.com/test.png',
    });
  });

  test('X publishes through the v2 create-post contract and returns an X URL', async () => {
    setNodeEnv('production');
    platformConfigurations.twitter.apiUrl = 'https://api.x.com/2/tweets';
    const resolveAccessToken = jest.fn(async () => 'x-user-access-token');
    const fetchMock = jest.fn<typeof fetch>().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: {
          id: 'post-123',
          text: 'Controlled live post',
        },
      }),
    } as Response);
    global.fetch = fetchMock;

    const result = await new TwitterAdapter(resolveAccessToken).publish(
      {
        text: 'Controlled live post',
      },
      { userId: 'user-1' }
    );

    expect(result).toEqual(
      expect.objectContaining({
        id: 'post-123',
        url: 'https://x.com/i/web/status/post-123',
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.x.com/2/tweets',
      expect.objectContaining({
        method: 'POST',
        headers: {
          Authorization: 'Bearer x-user-access-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          text: 'Controlled live post',
        }),
      })
    );
    expect(resolveAccessToken).toHaveBeenCalledWith('user-1');
  });

  test('X counts each link as 23 characters when checking the 280 limit', () => {
    const adapter = new TwitterAdapter();
    const longLink = `https://example.com/landing?${'utm_campaign=spring_launch&'.repeat(8)}x=1`;
    const text = `${'a'.repeat(250)} ${longLink}`;

    expect(text.length).toBeGreaterThan(280);
    expect(getXWeightedLength(text)).toBe(250 + 1 + 23);
    expect(adapter.validateContent({ text }).valid).toBe(true);
    expect(adapter.validateContent({ text: `${'a'.repeat(257)} ${longLink}` }).valid).toBe(false);
    expect(
      adapter.validateContent({
        text: 'Thread',
        isThread: true,
        threadParts: [{ order: 1, text: `${'a'.repeat(256)} ${longLink}` }],
      }).valid
    ).toBe(true);
  });

  test('X still rejects posts over 280 characters once links are weighted', () => {
    const result = new TwitterAdapter().validateContent({
      text: `${'a'.repeat(260)} http://example.com/a and https://example.com/b`,
    });

    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(['Content exceeds maximum length of 280 characters (312)']);
  });

  test('X fails closed without a tenant owner in production', async () => {
    setNodeEnv('production');
    const resolveAccessToken = jest.fn(async () => 'unused-token');

    await expect(
      new TwitterAdapter(resolveAccessToken).publish({ text: 'Do not publish without an owner' })
    ).rejects.toThrow('X account owner is required');
    expect(resolveAccessToken).not.toHaveBeenCalled();
  });

  test('X preserves HTTP status metadata for provider billing failures', async () => {
    setNodeEnv('production');
    const resolveAccessToken = jest.fn(async () => 'x-user-access-token');
    global.fetch = jest.fn<typeof fetch>().mockResolvedValue({
      ok: false,
      status: 402,
      statusText: 'Payment Required',
    } as Response);

    await expect(
      new TwitterAdapter(resolveAccessToken).publish(
        { text: 'Controlled live post' },
        { userId: 'user-1' }
      )
    ).rejects.toMatchObject({
      name: 'PlatformHttpError',
      response: { status: 402 },
    });
  });

  test('TikTok and Instagram are excluded from the default text-only content flow', () => {
    for (const slug of ['tiktok', 'instagram']) {
      const platform = platforms.find(candidate => candidate.slug === slug);

      expect(platform).toEqual(
        expect.objectContaining({
          defaultContentFlow: false,
          requiresMedia: true,
        })
      );
      expect(platform?.comingSoon).toBeUndefined();
    }
  });
});
