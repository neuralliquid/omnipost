import { afterEach, beforeAll, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { openMetaOAuthFlow, sealMetaOAuthFlow } from '../../lib/platforms/meta/flow';
import {
  createMetaAuthorizationRequest,
  exchangeMetaAuthorizationCode,
  exchangeMetaLongLivedToken,
  fetchMetaGrantedPermissions,
  fetchMetaPages,
  isMetaOAuthClientConfigured,
  metaAppSecretProof,
  MetaRequestError,
} from '../../lib/platforms/meta/oauth';
import {
  buildMetaCaption,
  publishFacebookPagePost,
  publishInstagramMedia,
} from '../../lib/platforms/meta/publish';
import { PlatformHttpError } from '../../lib/scheduler/errors';
import { decryptSecret } from '../../lib/platforms/x/crypto';

const mockFindUnique = jest.fn<(args: unknown) => Promise<unknown>>();
const mockUpsert = jest.fn<(args: unknown) => Promise<unknown>>();
const mockUpdateMany = jest.fn<(args: unknown) => Promise<{ count: number }>>();
const mockTransaction = jest.fn<(operations: Promise<unknown>[]) => Promise<unknown[]>>();

let repository: typeof import('../../lib/platforms/meta/repository');
let publisher: typeof import('../../lib/platforms/meta/publisher');

const originalEnvironment = { ...process.env };
const fetchMock = jest.fn<typeof fetch>();
const sleep = jest.fn(async (milliseconds: number) => {
  void milliseconds;
});
const account = { accessToken: 'page-token', accountId: '1001' };

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(),
    json: async () => body,
  } as Response;
}

function graphError(code: number, message: string, status = 400) {
  return jsonResponse({ error: { message, type: 'OAuthException', code } }, status);
}

function call(index: number) {
  const [input, init] = fetchMock.mock.calls[index];
  const url = new URL(String(input));
  const body = init?.body instanceof URLSearchParams ? init.body : new URLSearchParams();
  return {
    method: init?.method ?? 'GET',
    path: url.pathname,
    query: url.searchParams,
    body,
    headers: (init?.headers ?? {}) as Record<string, string>,
  };
}

function setNodeEnv(value: string) {
  Object.defineProperty(process.env, 'NODE_ENV', { value, configurable: true, writable: true });
}

beforeAll(async () => {
  jest.doMock('@/lib/db/prisma', () => ({
    __esModule: true,
    default: {
      platformAccount: {
        findUnique: mockFindUnique,
        upsert: mockUpsert,
        updateMany: mockUpdateMany,
      },
      $transaction: mockTransaction,
    },
  }));
  repository = await import('../../lib/platforms/meta/repository');
  publisher = await import('../../lib/platforms/meta/publisher');
});

beforeEach(() => {
  process.env.PLATFORM_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
  process.env.META_APP_ID = 'meta-app';
  process.env.META_APP_SECRET = 'meta-secret';
  process.env.META_OAUTH_REDIRECT_URI = 'https://omnipost.example/api/platforms/meta/callback';
  delete process.env.META_GRAPH_API_VERSION;
  delete process.env.META_LOGIN_CONFIG_ID;
  delete process.env.NEXT_PUBLIC_SITE_URL;
  global.fetch = fetchMock;
  fetchMock.mockReset();
  sleep.mockClear();
  mockFindUnique.mockReset();
  mockUpsert.mockReset();
  mockUpdateMany.mockReset();
  mockTransaction.mockReset();
  mockUpsert.mockImplementation(async args => args);
  mockUpdateMany.mockResolvedValue({ count: 1 });
  mockTransaction.mockImplementation(async operations => Promise.all(operations));
});

afterEach(() => {
  process.env = { ...originalEnvironment };
});

describe('Meta OAuth', () => {
  test('builds the Facebook Login URL with the Page and Instagram scopes', () => {
    const request = createMetaAuthorizationRequest();
    const url = new URL(request.authorizationUrl);
    expect(url.origin + url.pathname).toBe('https://www.facebook.com/v24.0/dialog/oauth');
    expect(url.searchParams.get('client_id')).toBe('meta-app');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://omnipost.example/api/platforms/meta/callback'
    );
    expect(url.searchParams.get('scope')?.split(',')).toEqual([
      'pages_show_list',
      'pages_manage_posts',
      'pages_read_engagement',
      'instagram_basic',
      'instagram_content_publish',
      'business_management',
    ]);
    expect(url.searchParams.get('state')).toBe(request.state);
    expect(request.state.length).toBeGreaterThanOrEqual(32);
  });

  test('signs in with a Facebook Login for Business configuration when one is set', () => {
    process.env.META_LOGIN_CONFIG_ID = '1234567890123456';
    try {
      const url = new URL(createMetaAuthorizationRequest().authorizationUrl);
      expect(url.searchParams.get('config_id')).toBe('1234567890123456');
      expect(url.searchParams.get('override_default_response_type')).toBe('true');
      expect(url.searchParams.get('response_type')).toBe('code');
      expect(url.searchParams.has('scope')).toBe(false);

      process.env.META_LOGIN_CONFIG_ID = 'not-a-number';
      const fallback = new URL(createMetaAuthorizationRequest().authorizationUrl);
      expect(fallback.searchParams.has('config_id')).toBe(false);
      expect(fallback.searchParams.get('scope')).toContain('pages_manage_posts');
    } finally {
      delete process.env.META_LOGIN_CONFIG_ID;
    }
  });

  test('validates the redirect URI path, scheme and fallback', () => {
    expect(isMetaOAuthClientConfigured()).toBe(true);
    process.env.META_OAUTH_REDIRECT_URI = 'https://omnipost.example/elsewhere';
    expect(isMetaOAuthClientConfigured()).toBe(false);

    delete process.env.META_OAUTH_REDIRECT_URI;
    expect(isMetaOAuthClientConfigured()).toBe(false);
    process.env.NEXT_PUBLIC_SITE_URL = 'https://omnipost.example/';
    expect(
      new URL(createMetaAuthorizationRequest().authorizationUrl).searchParams.get('redirect_uri')
    ).toBe('https://omnipost.example/api/platforms/meta/callback');

    const nodeEnv = process.env.NODE_ENV;
    setNodeEnv('production');
    process.env.NEXT_PUBLIC_SITE_URL = 'http://omnipost.example';
    expect(isMetaOAuthClientConfigured()).toBe(false);
    setNodeEnv(nodeEnv ?? 'test');

    process.env.NEXT_PUBLIC_SITE_URL = 'https://omnipost.example';
    delete process.env.META_APP_SECRET;
    expect(isMetaOAuthClientConfigured()).toBe(false);
  });

  test('seals the flow state and rejects it once expired or tampered', () => {
    const sealed = sealMetaOAuthFlow({
      state: 's'.repeat(40),
      userId: 'user-1',
      expiresAt: Date.now() + 60_000,
    });
    expect(openMetaOAuthFlow(sealed)?.userId).toBe('user-1');
    expect(
      openMetaOAuthFlow(
        sealMetaOAuthFlow({ state: 's'.repeat(40), userId: 'u', expiresAt: Date.now() - 1 })
      )
    ).toBeNull();
    expect(openMetaOAuthFlow('tampered')).toBeNull();
  });

  test('exchanges the code, then the short-lived token for a long-lived one', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ access_token: 'short', token_type: 'bearer' }))
      .mockResolvedValueOnce(jsonResponse({ access_token: 'long', expires_in: 5_184_000 }));
    const short = await exchangeMetaAuthorizationCode('code-1');
    const long = await exchangeMetaLongLivedToken(short.access_token);
    expect(long.access_token).toBe('long');

    const first = call(0);
    expect(first.method).toBe('POST');
    expect(first.path).toBe('/v24.0/oauth/access_token');
    expect(first.body.get('code')).toBe('code-1');
    expect(first.body.get('client_secret')).toBe('meta-secret');
    expect(first.body.get('redirect_uri')).toBe(
      'https://omnipost.example/api/platforms/meta/callback'
    );
    const second = call(1);
    expect(second.body.get('grant_type')).toBe('fb_exchange_token');
    expect(second.body.get('fb_exchange_token')).toBe('short');
  });

  test('carries the Graph error code from a refused exchange', async () => {
    fetchMock.mockResolvedValueOnce(graphError(100, 'Invalid verification code'));
    await expect(exchangeMetaAuthorizationCode('bad')).rejects.toMatchObject({
      status: 400,
      code: 100,
      providerMessage: 'Invalid verification code',
    });
  });

  test('lists Pages with tokens and linked Instagram accounts, signing with appsecret_proof', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        data: [
          { id: '1', name: 'First Page', access_token: 'p1' },
          {
            id: '2',
            name: 'Second Page',
            access_token: 'p2',
            instagram_business_account: { id: '17841', username: 'second_page' },
          },
          { id: '3', name: 'No task access' },
        ],
      })
    );
    const pages = await fetchMetaPages('user-token');
    expect(pages).toEqual([
      { id: '1', name: 'First Page', accessToken: 'p1', instagramAccount: null },
      {
        id: '2',
        name: 'Second Page',
        accessToken: 'p2',
        instagramAccount: { id: '17841', username: 'second_page' },
      },
    ]);
    const request = call(0);
    expect(request.path).toBe('/v24.0/me/accounts');
    expect(request.query.get('fields')).toBe(
      'id,name,access_token,instagram_business_account{id,username}'
    );
    expect(request.query.get('appsecret_proof')).toBe(
      metaAppSecretProof('user-token', 'meta-secret')
    );
    expect(request.query.get('access_token')).toBeNull();
    expect(request.headers.Authorization).toBe('Bearer user-token');
    expect(repository.chooseMetaPage(pages)?.id).toBe('2');
    expect(repository.chooseMetaPage(pages.slice(0, 1))?.id).toBe('1');
    expect(repository.chooseMetaPage([])).toBeNull();
  });

  test('reads only granted permissions', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        data: [
          { permission: 'pages_manage_posts', status: 'granted' },
          { permission: 'instagram_content_publish', status: 'declined' },
        ],
      })
    );
    await expect(fetchMetaGrantedPermissions('user-token')).resolves.toEqual([
      'pages_manage_posts',
    ]);
  });
});

describe('Meta account storage', () => {
  const page = {
    id: '1001',
    name: 'Example Page',
    accessToken: 'page-token',
    instagramAccount: { id: '17841', username: 'example' },
  };

  test('stores the Page and its Instagram account with the encrypted Page token', async () => {
    await repository.saveMetaAccounts('user-1', page, page.instagramAccount, [
      'pages_manage_posts',
    ]);
    expect(mockUpsert).toHaveBeenCalledTimes(2);
    const [facebookWrite, instagramWrite] = mockUpsert.mock.calls.map(
      ([args]) =>
        args as {
          create: {
            platform: string;
            providerAccountId: string;
            encryptedAccessToken: string;
            expiresAt: Date | null;
          };
        }
    );
    expect(facebookWrite.create).toMatchObject({
      platform: 'facebook',
      providerAccountId: '1001',
      expiresAt: null,
    });
    expect(instagramWrite.create).toMatchObject({
      platform: 'instagram',
      providerAccountId: '17841',
    });
    expect(facebookWrite.create.encryptedAccessToken).not.toContain('page-token');
    expect(
      decryptSecret(instagramWrite.create.encryptedAccessToken, 'meta-page-access-token')
    ).toBe('page-token');
    expect(mockUpdateMany).not.toHaveBeenCalled();
  });

  test('revokes a stored Instagram account when the Page has none', async () => {
    await repository.saveMetaAccounts('user-1', { ...page, instagramAccount: null }, null, []);
    expect(mockUpsert).toHaveBeenCalledTimes(1);
    expect(mockUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'user-1', platform: 'instagram', status: { not: 'revoked' } },
        data: expect.objectContaining({ status: 'revoked', encryptedAccessToken: '' }),
      })
    );
  });

  test('refuses to publish without a connected account', async () => {
    mockFindUnique.mockResolvedValueOnce({ status: 'revoked', encryptedAccessToken: '' });
    await expect(repository.getMetaPublishingAccount('user-1', 'instagram')).rejects.toThrow(
      'Instagram account is not connected'
    );
  });
});

describe('Captions', () => {
  test('appends hashtags that are not already in the text', () => {
    expect(
      buildMetaCaption('New story #ReadTogether', ['readtogether', '#Kids', 'bad tag'], 100)
    ).toBe('New story #ReadTogether\n\n#Kids');
    expect(buildMetaCaption('', ['One'], 100)).toBe('#One');
  });

  test('adds hashtags only while the caption fits and rejects text that is too long', () => {
    const text = 'x'.repeat(2190);
    expect(buildMetaCaption(text, ['Short', 'AnotherOne'], 2200)).toBe(`${text}\n\n#Short`);
    expect(() => buildMetaCaption('x'.repeat(2201), [], 2200)).toThrow(MetaRequestError);
    expect(buildMetaCaption('a', ['b', 'c', 'd'], 100, 2)).toBe('a\n\n#b #c');
  });
});

describe('Facebook Page publishing', () => {
  test('posts text to the Page feed', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ id: '1001_2002' }));
    const result = await publishFacebookPagePost(
      account,
      { text: 'Hello', hashtags: ['News'] },
      { fetchImpl: fetchMock }
    );
    expect(result).toEqual({
      platformPostId: '1001_2002',
      url: 'https://www.facebook.com/1001/posts/2002',
    });
    const request = call(0);
    expect(request.method).toBe('POST');
    expect(request.path).toBe('/v24.0/1001/feed');
    expect(request.body.get('message')).toBe('Hello\n\n#News');
    expect(request.body.get('appsecret_proof')).toBe(
      metaAppSecretProof('page-token', 'meta-secret')
    );
  });

  test('posts one image as a photo with a caption', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ id: '3003', post_id: '1001_3004' }));
    const result = await publishFacebookPagePost(
      account,
      { text: 'Look', mediaUrls: ['https://cdn.example/a.jpg'] },
      { fetchImpl: fetchMock }
    );
    expect(result.platformPostId).toBe('1001_3004');
    const request = call(0);
    expect(request.path).toBe('/v24.0/1001/photos');
    expect(request.body.get('url')).toBe('https://cdn.example/a.jpg');
    expect(request.body.get('caption')).toBe('Look');
  });

  test('posts one video by URL with a description', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ id: '4004' }));
    const result = await publishFacebookPagePost(
      account,
      { text: 'Watch', mediaUrls: ['https://cdn.example/clip.MOV'] },
      { fetchImpl: fetchMock }
    );
    expect(result).toEqual({
      platformPostId: '4004',
      url: 'https://www.facebook.com/1001/videos/4004',
    });
    const request = call(0);
    expect(request.path).toBe('/v24.0/1001/videos');
    expect(request.body.get('file_url')).toBe('https://cdn.example/clip.MOV');
    expect(request.body.get('description')).toBe('Watch');
  });

  test('uploads several images unpublished and attaches them to one feed post', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ id: 'p1' }))
      .mockResolvedValueOnce(jsonResponse({ id: 'p2' }))
      .mockResolvedValueOnce(jsonResponse({ id: '1001_5005' }));
    await publishFacebookPagePost(
      account,
      { text: 'Album', mediaUrls: ['https://cdn.example/1.jpg', 'https://cdn.example/2.png'] },
      { fetchImpl: fetchMock }
    );
    expect(call(0).body.get('published')).toBe('false');
    expect(call(1).body.get('url')).toBe('https://cdn.example/2.png');
    const feed = call(2);
    expect(feed.path).toBe('/v24.0/1001/feed');
    expect(feed.body.get('message')).toBe('Album');
    expect(JSON.parse(feed.body.get('attached_media[0]') ?? '')).toEqual({ media_fbid: 'p1' });
    expect(JSON.parse(feed.body.get('attached_media[1]') ?? '')).toEqual({ media_fbid: 'p2' });
  });
});

describe('Instagram publishing', () => {
  test('requires at least one media item', async () => {
    await expect(
      publishInstagramMedia(account, { text: 'Text only' }, { fetchImpl: fetchMock })
    ).rejects.toMatchObject({ status: 400 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('publishes one image and returns its permalink', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ id: 'c1' }))
      .mockResolvedValueOnce(jsonResponse({ status_code: 'FINISHED' }))
      .mockResolvedValueOnce(jsonResponse({ id: 'm1' }))
      .mockResolvedValueOnce(jsonResponse({ permalink: 'https://www.instagram.com/p/abc/' }));
    const result = await publishInstagramMedia(
      account,
      { text: 'Hi', hashtags: ['Books'], mediaUrls: ['https://cdn.example/a.jpg'] },
      { fetchImpl: fetchMock, sleep }
    );
    expect(result).toEqual({ platformPostId: 'm1', url: 'https://www.instagram.com/p/abc/' });
    expect(call(0).path).toBe('/v24.0/1001/media');
    expect(call(0).body.get('image_url')).toBe('https://cdn.example/a.jpg');
    expect(call(0).body.get('caption')).toBe('Hi\n\n#Books');
    expect(call(1).query.get('fields')).toBe('status_code,status');
    expect(call(2).path).toBe('/v24.0/1001/media_publish');
    expect(call(2).body.get('creation_id')).toBe('c1');
    expect(sleep).not.toHaveBeenCalled();
  });

  test('publishes a video as a reel after polling until processing finishes', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ id: 'c2' }))
      .mockResolvedValueOnce(jsonResponse({ status_code: 'IN_PROGRESS' }))
      .mockResolvedValueOnce(jsonResponse({ status_code: 'IN_PROGRESS' }))
      .mockResolvedValueOnce(jsonResponse({ status_code: 'FINISHED' }))
      .mockResolvedValueOnce(jsonResponse({ id: 'm2' }))
      .mockRejectedValueOnce(new Error('network down'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const result = await publishInstagramMedia(
      account,
      { text: 'Reel', mediaUrls: ['https://cdn.example/clip.mp4'] },
      { fetchImpl: fetchMock, sleep }
    );
    warn.mockRestore();
    expect(call(0).body.get('media_type')).toBe('REELS');
    expect(call(0).body.get('video_url')).toBe('https://cdn.example/clip.mp4');
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(3_000);
    // A failed permalink read after publishing must not fail the job.
    expect(result).toEqual({ platformPostId: 'm2', url: 'https://www.instagram.com/' });
  });

  test('builds a carousel from child containers, then publishes the parent', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ id: 'child-1' }))
      .mockResolvedValueOnce(jsonResponse({ status_code: 'FINISHED' }))
      .mockResolvedValueOnce(jsonResponse({ id: 'child-2' }))
      .mockResolvedValueOnce(jsonResponse({ status_code: 'FINISHED' }))
      .mockResolvedValueOnce(jsonResponse({ id: 'parent' }))
      .mockResolvedValueOnce(jsonResponse({ status_code: 'FINISHED' }))
      .mockResolvedValueOnce(jsonResponse({ id: 'm3' }))
      .mockResolvedValueOnce(jsonResponse({ permalink: 'https://www.instagram.com/p/xyz/' }));
    await publishInstagramMedia(
      account,
      {
        text: 'Carousel',
        mediaUrls: ['https://cdn.example/1.jpg', 'https://cdn.example/2.mp4'],
      },
      { fetchImpl: fetchMock, sleep }
    );
    expect(call(0).body.get('is_carousel_item')).toBe('true');
    expect(call(0).body.get('caption')).toBeNull();
    expect(call(2).body.get('media_type')).toBe('VIDEO');
    const parent = call(4);
    expect(parent.body.get('media_type')).toBe('CAROUSEL');
    expect(parent.body.get('children')).toBe('child-1,child-2');
    expect(parent.body.get('caption')).toBe('Carousel');
    expect(call(6).body.get('creation_id')).toBe('parent');
  });

  test('stops when Instagram reports a processing error, without publishing', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ id: 'c4' }))
      .mockResolvedValueOnce(jsonResponse({ status_code: 'ERROR', status: 'Unsupported format' }));
    await expect(
      publishInstagramMedia(
        account,
        { text: 'x', mediaUrls: ['https://cdn.example/a.jpg'] },
        { fetchImpl: fetchMock, sleep }
      )
    ).rejects.toMatchObject({
      status: 400,
      providerMessage: expect.stringContaining('Unsupported'),
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test('gives up after the polling budget with a retryable status', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ id: 'c5' }))
      .mockResolvedValue(jsonResponse({ status_code: 'IN_PROGRESS' }));
    await expect(
      publishInstagramMedia(
        account,
        { text: 'x', mediaUrls: ['https://cdn.example/a.mp4'] },
        { fetchImpl: fetchMock, sleep, maxPollAttempts: 3 }
      )
    ).rejects.toMatchObject({ status: 504 });
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  test('rejects more than ten carousel items', async () => {
    const mediaUrls = Array.from({ length: 11 }, (_, index) => `https://cdn.example/${index}.jpg`);
    await expect(
      publishInstagramMedia(account, { text: 'x', mediaUrls }, { fetchImpl: fetchMock })
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe('Meta publisher', () => {
  test('publishes to the Page resolved for the user', async () => {
    const resolveAccount = jest.fn(async () => account);
    fetchMock.mockResolvedValueOnce(jsonResponse({ id: '1001_7' }));
    const result = await publisher.publishToFacebook(
      'user-1',
      { text: 'Hello' },
      { resolveAccount, fetchImpl: fetchMock }
    );
    expect(resolveAccount).toHaveBeenCalledWith('user-1', 'facebook');
    expect(result).toMatchObject({ id: '1001_7', url: 'https://www.facebook.com/1001/posts/7' });
    expect(publisher.FACEBOOK_MAX_LENGTH).toBe(63206);
    expect(publisher.INSTAGRAM_MAX_LENGTH).toBe(2200);
  });

  test('a job scheduled for another Page or account is refused before anything is sent', async () => {
    fetchMock.mockClear();
    await expect(
      publisher.publishToFacebook(
        'user-1',
        { text: 'Hello' },
        { resolveAccount: async () => account, fetchImpl: fetchMock },
        'another-page'
      )
    ).rejects.toMatchObject({ code: 'ACCOUNT_CHANGED', retryable: false });
    await expect(
      publisher.publishToInstagram(
        'user-1',
        { text: 'x', mediaUrls: ['https://cdn.example/a.jpg'] },
        {
          resolveVaultAccount: async () => ({ accountId: 'vault:new', fetchImpl: fetchMock }),
          fetchImpl: fetchMock,
        },
        'vault:old'
      )
    ).rejects.toMatchObject({ code: 'ACCOUNT_CHANGED' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test.each([
    [190, 400, 401],
    [200, 403, 403],
    [4, 400, 429],
    [2, 500, 503],
    [100, 400, 400],
  ])('maps Graph error code %i (HTTP %i) to scheduler status %i', async (code, http, expected) => {
    fetchMock.mockResolvedValueOnce(graphError(code, 'Graph said no', http));
    const failure = publisher.publishToInstagram(
      'user-1',
      { text: 'x', mediaUrls: ['https://cdn.example/a.jpg'] },
      { resolveAccount: async () => account, fetchImpl: fetchMock, sleep }
    );
    await expect(failure).rejects.toBeInstanceOf(PlatformHttpError);
    await expect(failure).rejects.toMatchObject({
      response: { status: expected, data: { message: 'Graph said no' } },
    });
  });

  test('reports a missing media item as a non-retryable Instagram error', async () => {
    await expect(
      publisher.publishToInstagram('user-1', { text: 'x' }, { resolveAccount: async () => account })
    ).rejects.toMatchObject({ name: 'PlatformHttpError', response: { status: 400 } });
  });
});
