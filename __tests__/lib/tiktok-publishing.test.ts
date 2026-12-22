import { afterEach, beforeAll, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { decryptSecret, encryptSecret } from '../../lib/platforms/x/crypto';
import { openTikTokOAuthFlow, sealTikTokOAuthFlow } from '../../lib/platforms/tiktok/flow';
import {
  createTikTokAuthorizationRequest,
  exchangeTikTokAuthorizationCode,
  fetchTikTokIdentity,
  isTikTokOAuthClientConfigured,
  TikTokRequestError,
} from '../../lib/platforms/tiktok/oauth';
import {
  buildTikTokCaption,
  chooseTikTokPrivacyLevel,
  classifyTikTokMedia,
  fetchTikTokCreatorSummary,
  publishTikTokPost,
} from '../../lib/platforms/tiktok/publish';
import type { TikTokPostSettings } from '../../lib/platforms/tiktok/post-settings';
import { PlatformHttpError, PublishUnconfirmedError } from '../../lib/scheduler/errors';

const mockFindUnique = jest.fn<(args: unknown) => Promise<unknown>>();
const mockUpsert = jest.fn<(args: unknown) => Promise<unknown>>();
const mockUpdateMany = jest.fn<(args: unknown) => Promise<{ count: number }>>();

const originalEnvironment = { ...process.env };
const fetchMock = jest.fn<typeof fetch>();

let repository: typeof import('../../lib/platforms/tiktok/repository');
let publisher: typeof import('../../lib/platforms/tiktok/publisher');

function jsonResponse(body: unknown, status = 200) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(),
    json: async () => JSON.parse(raw) as unknown,
    text: async () => raw,
  } as Response;
}

const ok = { code: 'ok', message: '', log_id: 'log-1' };

function creatorInfo(privacyLevels: string[], overrides: Record<string, unknown> = {}) {
  return jsonResponse({
    data: {
      creator_username: 'example_creator',
      creator_nickname: 'Example',
      privacy_level_options: privacyLevels,
      comment_disabled: false,
      duet_disabled: true,
      stitch_disabled: false,
      max_video_post_duration_sec: 300,
      ...overrides,
    },
    error: ok,
  });
}

function requestBody(call: number): Record<string, unknown> {
  const init = fetchMock.mock.calls[call][1];
  return JSON.parse(String(init?.body)) as Record<string, unknown>;
}

function requestUrl(call: number): string {
  return String(fetchMock.mock.calls[call][0]);
}

const noSleep = async () => undefined;

beforeAll(async () => {
  jest.doMock('@/lib/db/prisma', () => ({
    __esModule: true,
    default: {
      platformAccount: {
        findUnique: mockFindUnique,
        upsert: mockUpsert,
        updateMany: mockUpdateMany,
      },
    },
  }));
  repository = await import('../../lib/platforms/tiktok/repository');
  publisher = await import('../../lib/platforms/tiktok/publisher');
});

beforeEach(() => {
  process.env.PLATFORM_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  process.env.TIKTOK_CLIENT_KEY = 'tt-client-key';
  process.env.TIKTOK_CLIENT_SECRET = 'tt-client-secret';
  process.env.TIKTOK_OAUTH_REDIRECT_URI = 'https://omnipost.example/api/platforms/tiktok/callback';
  global.fetch = fetchMock;
  fetchMock.mockReset();
  mockFindUnique.mockReset();
  mockUpsert.mockReset();
  mockUpdateMany.mockReset();
});

afterEach(() => {
  process.env = { ...originalEnvironment };
});

describe('TikTok OAuth', () => {
  test('is configured only with a client key, secret and the callback path', () => {
    expect(isTikTokOAuthClientConfigured()).toBe(true);
    process.env.TIKTOK_OAUTH_REDIRECT_URI = 'https://omnipost.example/elsewhere';
    expect(isTikTokOAuthClientConfigured()).toBe(false);
    delete process.env.TIKTOK_OAUTH_REDIRECT_URI;
    process.env.NEXT_PUBLIC_SITE_URL = 'https://omnipost.example/';
    expect(isTikTokOAuthClientConfigured()).toBe(true);
    delete process.env.TIKTOK_CLIENT_SECRET;
    expect(isTikTokOAuthClientConfigured()).toBe(false);
  });

  test('builds the authorization URL with client_key, scopes and state', () => {
    const request = createTikTokAuthorizationRequest();
    const url = new URL(request.authorizationUrl);
    expect(url.origin + url.pathname).toBe('https://www.tiktok.com/v2/auth/authorize/');
    expect(url.searchParams.get('client_key')).toBe('tt-client-key');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('scope')).toBe('user.info.basic,video.publish');
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://omnipost.example/api/platforms/tiktok/callback'
    );
    expect(url.searchParams.get('state')).toBe(request.state);
    expect(request.state.length).toBeGreaterThanOrEqual(32);
  });

  test('seals the flow state and rejects it once expired or tampered with', () => {
    const sealed = sealTikTokOAuthFlow({
      state: 's'.repeat(40),
      userId: 'user-1',
      expiresAt: Date.now() + 60_000,
    });
    expect(openTikTokOAuthFlow(sealed)?.userId).toBe('user-1');
    expect(
      openTikTokOAuthFlow(
        sealTikTokOAuthFlow({ state: 's'.repeat(40), userId: 'u', expiresAt: Date.now() - 1 })
      )
    ).toBeNull();
    expect(openTikTokOAuthFlow('tampered')).toBeNull();
  });

  test('exchanges the code with a form-encoded body', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        access_token: 'access-1',
        expires_in: 86_400,
        refresh_token: 'refresh-1',
        refresh_expires_in: 31_536_000,
        open_id: 'open-1',
        scope: 'user.info.basic,video.publish',
        token_type: 'Bearer',
      })
    );
    const tokens = await exchangeTikTokAuthorizationCode('code-1');
    expect(tokens.refresh_token).toBe('refresh-1');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://open.tiktokapis.com/v2/oauth/token/');
    const body = init?.body as URLSearchParams;
    expect(body.get('grant_type')).toBe('authorization_code');
    expect(body.get('client_key')).toBe('tt-client-key');
    expect(body.get('client_secret')).toBe('tt-client-secret');
    expect(body.get('code')).toBe('code-1');
  });

  test('treats an error body as a failure even with HTTP 200', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: 'invalid_grant', error_description: 'Code expired', log_id: 'x' })
    );
    await expect(exchangeTikTokAuthorizationCode('old')).rejects.toMatchObject({
      status: 400,
      code: 'invalid_grant',
      providerMessage: 'Code expired',
    });
  });

  test('reads the open id and display name', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ data: { user: { open_id: 'open-1', display_name: 'Example' } }, error: ok })
    );
    await expect(fetchTikTokIdentity('token')).resolves.toEqual({ id: 'open-1', name: 'Example' });
    expect(requestUrl(0)).toBe(
      'https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name'
    );
  });
});

describe('TikTok token storage and refresh', () => {
  function storedAccount(expiresInMs: number, overrides: Record<string, unknown> = {}) {
    return {
      id: 'account-1',
      userId: 'user-1',
      platform: 'tiktok',
      providerAccountId: 'open-1',
      encryptedAccessToken: encryptSecret('old-access', 'tiktok-access-token'),
      encryptedRefreshToken: encryptSecret('old-refresh', 'tiktok-refresh-token'),
      tokenType: 'bearer',
      scopes: 'user.info.basic,video.publish',
      expiresAt: new Date(Date.now() + expiresInMs),
      status: 'connected',
      connectedAt: new Date('2026-12-01T00:00:00Z'),
      updatedAt: new Date('2026-12-16T00:00:00Z'),
      ...overrides,
    };
  }

  test('saves both tokens encrypted', async () => {
    mockFindUnique.mockResolvedValueOnce(null);
    mockUpsert.mockResolvedValueOnce({ id: 'account-1' });
    await repository.saveTikTokAccount(
      'user-1',
      { id: 'open-1', name: 'Example' },
      {
        access_token: 'plain-access',
        refresh_token: 'plain-refresh',
        expires_in: 86_400,
        open_id: 'open-1',
      }
    );
    const call = mockUpsert.mock.calls[0][0] as {
      create: { encryptedAccessToken: string; encryptedRefreshToken: string; platform: string };
    };
    expect(call.create.platform).toBe('tiktok');
    expect(call.create.encryptedAccessToken).not.toContain('plain-access');
    expect(decryptSecret(call.create.encryptedRefreshToken, 'tiktok-refresh-token')).toBe(
      'plain-refresh'
    );
  });

  test('returns the stored access token while it has more than five minutes left', async () => {
    mockFindUnique.mockResolvedValueOnce(storedAccount(60 * 60 * 1000));
    await expect(repository.getValidTikTokAccessToken('user-1')).resolves.toBe('old-access');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('refreshes a token that expires within five minutes and stores the new pair', async () => {
    mockFindUnique.mockResolvedValueOnce(storedAccount(2 * 60 * 1000));
    mockUpdateMany.mockResolvedValue({ count: 1 });
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        access_token: 'new-access',
        expires_in: 86_400,
        refresh_token: 'new-refresh',
        open_id: 'open-1',
        scope: 'user.info.basic,video.publish',
      })
    );

    await expect(repository.getValidTikTokAccessToken('user-1')).resolves.toBe('new-access');

    const body = fetchMock.mock.calls[0][1]?.body as URLSearchParams;
    expect(body.get('grant_type')).toBe('refresh_token');
    expect(body.get('refresh_token')).toBe('old-refresh');
    const claim = mockUpdateMany.mock.calls[0][0] as { data: { status: string } };
    expect(claim.data.status).toBe('refreshing');
    const saved = mockUpdateMany.mock.calls[1][0] as {
      where: { status: string };
      data: { status: string; encryptedAccessToken: string; encryptedRefreshToken: string };
    };
    expect(saved.where.status).toBe('refreshing');
    expect(saved.data.status).toBe('connected');
    expect(decryptSecret(saved.data.encryptedAccessToken, 'tiktok-access-token')).toBe(
      'new-access'
    );
    expect(decryptSecret(saved.data.encryptedRefreshToken, 'tiktok-refresh-token')).toBe(
      'new-refresh'
    );
  });

  test('marks the account expired when TikTok refuses the refresh token', async () => {
    mockFindUnique.mockResolvedValueOnce(storedAccount(-60 * 1000));
    mockUpdateMany.mockResolvedValue({ count: 1 });
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: 'invalid_grant', error_description: 'Refresh token expired' })
    );

    await expect(repository.getValidTikTokAccessToken('user-1')).rejects.toThrow(
      'reconnect TikTok'
    );
    const failure = mockUpdateMany.mock.calls[1][0] as {
      data: { status: string; encryptedRefreshToken: string | null };
    };
    expect(failure.data).toEqual({ status: 'expired', encryptedRefreshToken: null });
  });

  test('keeps the account connected when the refresh fails for another reason', async () => {
    mockFindUnique.mockResolvedValueOnce(storedAccount(-60 * 1000));
    mockUpdateMany.mockResolvedValue({ count: 1 });
    fetchMock.mockResolvedValueOnce(jsonResponse({}, 503));

    await expect(repository.getValidTikTokAccessToken('user-1')).rejects.toBeInstanceOf(
      TikTokRequestError
    );
    const failure = mockUpdateMany.mock.calls[1][0] as { data: { status: string } };
    expect(failure.data).toEqual({ status: 'connected' });
  });

  test('disconnects even when the revoke at TikTok fails', async () => {
    mockFindUnique.mockResolvedValueOnce(storedAccount(60 * 60 * 1000));
    mockUpdateMany.mockResolvedValueOnce({ count: 1 });
    fetchMock.mockResolvedValueOnce(jsonResponse({}, 500));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

    await expect(repository.disconnectTikTokAccount('user-1')).resolves.toBe(true);
    expect(requestUrl(0)).toBe('https://open.tiktokapis.com/v2/oauth/revoke/');
    const update = mockUpdateMany.mock.calls[0][0] as { data: { status: string } };
    expect(update.data.status).toBe('revoked');
    warn.mockRestore();
  });
});

describe('TikTok captions, media and privacy', () => {
  test('adds hashtags the text does not already contain', () => {
    expect(
      buildTikTokCaption({
        text: 'Story time #ReadTogether',
        hashtags: ['readtogether', '#Books', 'Books', 'Kids'],
      })
    ).toBe('Story time #ReadTogether\n\n#Books #Kids');
  });

  test('keeps the caption within 2200 characters and drops hashtags that do not fit', () => {
    const caption = buildTikTokCaption({ text: 'a'.repeat(2195), hashtags: ['Long', 'X'] });
    expect(caption.length).toBeLessThanOrEqual(2200);
    expect(caption).toBe(`${'a'.repeat(2195)}\n\n#X`);
    expect(buildTikTokCaption({ text: 'b'.repeat(3000) }).length).toBe(2200);
  });

  test('posts publicly only from an audited app', () => {
    const options = ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY'];
    expect(chooseTikTokPrivacyLevel(options, true)).toBe('PUBLIC_TO_EVERYONE');
    expect(chooseTikTokPrivacyLevel(options, false)).toBe('SELF_ONLY');
    expect(chooseTikTokPrivacyLevel(['MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY'], true)).toBe(
      'SELF_ONLY'
    );
    expect(chooseTikTokPrivacyLevel(options, true, 'MUTUAL_FOLLOW_FRIENDS')).toBe(
      'MUTUAL_FOLLOW_FRIENDS'
    );
    expect(chooseTikTokPrivacyLevel(options, false, 'PUBLIC_TO_EVERYONE')).toBe('SELF_ONLY');
  });

  test('routes one video to a video post and images to a photo post', () => {
    expect(classifyTikTokMedia(['https://cdn.example/clip.MP4?v=1'])).toEqual({
      kind: 'video',
      videoUrl: 'https://cdn.example/clip.MP4?v=1',
    });
    expect(
      classifyTikTokMedia(['https://cdn.example/a.jpg', 'https://cdn.example/b.webp'])
    ).toEqual({
      kind: 'photo',
      photoUrls: ['https://cdn.example/a.jpg', 'https://cdn.example/b.webp'],
    });
  });

  test('rejects PNG photos, missing media, mixed media and too many photos', () => {
    expect(() => classifyTikTokMedia(['https://cdn.example/a.png'])).toThrow(
      expect.objectContaining({ status: 400, code: 'unsupported_image_format' })
    );
    expect(() => classifyTikTokMedia([])).toThrow('TikTok posts need a video or photos');
    expect(() =>
      classifyTikTokMedia(['https://cdn.example/a.mp4', 'https://cdn.example/b.jpg'])
    ).toThrow(expect.objectContaining({ code: 'mixed_media' }));
    const photos = Array.from({ length: 36 }, (_, i) => `https://cdn.example/${i}.jpg`);
    expect(() => classifyTikTokMedia(photos)).toThrow(
      expect.objectContaining({ code: 'too_many_photos' })
    );
  });
});

describe('TikTok publishing', () => {
  test('publishes a video from a URL and polls until complete', async () => {
    fetchMock
      .mockResolvedValueOnce(creatorInfo(['PUBLIC_TO_EVERYONE', 'SELF_ONLY']))
      .mockResolvedValueOnce(jsonResponse({ data: { publish_id: 'v_pub_url~1' }, error: ok }))
      .mockResolvedValueOnce(jsonResponse({ data: { status: 'PROCESSING_DOWNLOAD' }, error: ok }))
      .mockResolvedValueOnce(
        jsonResponse(
          `{"data":{"status":"PUBLISH_COMPLETE","publicaly_available_post_id":[7300000000000000123]},"error":{"code":"ok","message":"","log_id":"l"}}`
        )
      );
    const sleep = jest.fn(noSleep);

    const outcome = await publishTikTokPost(
      'token',
      { text: 'New clip', hashtags: ['Demo'], mediaUrls: ['https://cdn.example/clip.mp4'] },
      { audited: true, fetch: fetchMock, sleep }
    );

    expect(requestUrl(0)).toBe('https://open.tiktokapis.com/v2/post/publish/creator_info/query/');
    expect(requestUrl(1)).toBe('https://open.tiktokapis.com/v2/post/publish/video/init/');
    expect(requestBody(1)).toEqual({
      post_info: {
        title: 'New clip\n\n#Demo',
        privacy_level: 'PUBLIC_TO_EVERYONE',
        disable_comment: false,
        disable_duet: true,
        disable_stitch: false,
        brand_content_toggle: false,
        brand_organic_toggle: false,
      },
      source_info: { source: 'PULL_FROM_URL', video_url: 'https://cdn.example/clip.mp4' },
    });
    expect(requestUrl(2)).toBe('https://open.tiktokapis.com/v2/post/publish/status/fetch/');
    expect(requestBody(2)).toEqual({ publish_id: 'v_pub_url~1' });
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(5_000);
    expect(outcome).toMatchObject({
      platformPostId: '7300000000000000123',
      publishId: 'v_pub_url~1',
      privacy: 'PUBLIC_TO_EVERYONE',
      mediaType: 'VIDEO',
      status: 'PUBLISH_COMPLETE',
      url: 'https://www.tiktok.com/@example_creator/video/7300000000000000123',
    });
  });

  test('sends exactly what the person chose on the post screen', async () => {
    fetchMock
      .mockResolvedValueOnce(
        creatorInfo(['PUBLIC_TO_EVERYONE', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY'], {
          stitch_disabled: true,
        })
      )
      .mockResolvedValueOnce(jsonResponse({ data: { publish_id: 'v_pub_url~2' }, error: ok }))
      .mockResolvedValueOnce(jsonResponse({ data: { status: 'PUBLISH_COMPLETE' }, error: ok }));
    const tiktok: TikTokPostSettings = {
      privacyLevel: 'FOLLOWER_OF_CREATOR',
      allowComment: true,
      allowDuet: true,
      allowStitch: true,
      commercialContent: { enabled: true, yourBrand: true, brandedContent: true },
      consented: true,
    };

    const outcome = await publishTikTokPost(
      'token',
      { text: 'Launch clip', mediaUrls: ['https://cdn.example/clip.mp4'], tiktok },
      { audited: true, fetch: fetchMock, sleep: noSleep }
    );

    expect(requestBody(1)).toMatchObject({
      post_info: {
        privacy_level: 'FOLLOWER_OF_CREATOR',
        disable_comment: false,
        // The account turned Duet and Stitch off, so they stay off whatever was ticked.
        disable_duet: true,
        disable_stitch: true,
        brand_content_toggle: true,
        brand_organic_toggle: true,
      },
    });
    expect(outcome.privacy).toBe('FOLLOWER_OF_CREATOR');
  });

  test('refuses a chosen privacy level the app or the account cannot use', async () => {
    const tiktok: TikTokPostSettings = {
      privacyLevel: 'PUBLIC_TO_EVERYONE',
      allowComment: false,
      allowDuet: false,
      allowStitch: false,
      commercialContent: { enabled: false, yourBrand: false, brandedContent: false },
      consented: true,
    };
    const content = { text: 'Clip', mediaUrls: ['https://cdn.example/clip.mp4'], tiktok };

    fetchMock.mockResolvedValueOnce(creatorInfo(['PUBLIC_TO_EVERYONE', 'SELF_ONLY']));
    await expect(
      publishTikTokPost('token', content, { audited: false, fetch: fetchMock, sleep: noSleep })
    ).rejects.toMatchObject({ code: 'privacy_level_unavailable' });

    fetchMock.mockResolvedValueOnce(creatorInfo(['SELF_ONLY']));
    await expect(
      publishTikTokPost('token', content, { audited: true, fetch: fetchMock, sleep: noSleep })
    ).rejects.toMatchObject({ code: 'privacy_level_unavailable' });

    // An empty list offers nothing, so a saved choice is refused there too.
    fetchMock.mockResolvedValueOnce(creatorInfo([]));
    await expect(
      publishTikTokPost(
        'token',
        { ...content, tiktok: { ...tiktok, privacyLevel: 'SELF_ONLY' } },
        { audited: true, fetch: fetchMock, sleep: noSleep }
      )
    ).rejects.toMatchObject({ code: 'privacy_level_unavailable' });

    // Nothing was sent to TikTok beyond the creator info reads.
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  test('reads the creator summary for the post screen', async () => {
    fetchMock.mockResolvedValueOnce(
      creatorInfo(['PUBLIC_TO_EVERYONE', 'SELF_ONLY', 'UNKNOWN_LEVEL'])
    );
    await expect(fetchTikTokCreatorSummary('token', fetchMock)).resolves.toEqual({
      nickname: 'Example',
      username: 'example_creator',
      privacyLevelOptions: ['PUBLIC_TO_EVERYONE', 'SELF_ONLY'],
      commentDisabled: false,
      duetDisabled: true,
      stitchDisabled: false,
      maxVideoPostDurationSec: 300,
    });

    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        data: {},
        error: { code: 'spam_risk_too_many_posts', message: 'Too many posts', log_id: 'l' },
      })
    );
    await expect(fetchTikTokCreatorSummary('token', fetchMock)).rejects.toBeInstanceOf(
      TikTokRequestError
    );
  });

  test('publishes photos as a private post from an unaudited app', async () => {
    fetchMock
      .mockResolvedValueOnce(creatorInfo(['PUBLIC_TO_EVERYONE', 'SELF_ONLY']))
      .mockResolvedValueOnce(jsonResponse({ data: { publish_id: 'p_pub_url~1' }, error: ok }))
      .mockResolvedValueOnce(
        jsonResponse({
          data: { status: 'PUBLISH_COMPLETE', publicaly_available_post_id: [] },
          error: ok,
        })
      );
    const text = `${'Photo story '.repeat(10)}end`;

    const outcome = await publishTikTokPost(
      'token',
      { text, mediaUrls: ['https://cdn.example/a.jpeg', 'https://cdn.example/b.webp'] },
      { audited: false, fetch: fetchMock, sleep: noSleep }
    );

    expect(requestUrl(1)).toBe('https://open.tiktokapis.com/v2/post/publish/content/init/');
    const body = requestBody(1) as {
      media_type: string;
      post_mode: string;
      post_info: { title: string; description: string; privacy_level: string };
      source_info: Record<string, unknown>;
    };
    expect(body.media_type).toBe('PHOTO');
    expect(body.post_mode).toBe('DIRECT_POST');
    expect(body.post_info.privacy_level).toBe('SELF_ONLY');
    expect(body.post_info.title.length).toBeLessThanOrEqual(90);
    expect(text.startsWith(body.post_info.title)).toBe(true);
    expect(body.post_info.description).toBe(text);
    expect(body.source_info).toEqual({
      source: 'PULL_FROM_URL',
      photo_images: ['https://cdn.example/a.jpeg', 'https://cdn.example/b.webp'],
      photo_cover_index: 0,
    });
    expect(outcome).toMatchObject({
      platformPostId: 'p_pub_url~1',
      privacy: 'SELF_ONLY',
      mediaType: 'PHOTO',
      url: 'https://www.tiktok.com/@example_creator',
    });
  });

  test('fails when TikTok reports the post FAILED', async () => {
    fetchMock
      .mockResolvedValueOnce(creatorInfo(['SELF_ONLY']))
      .mockResolvedValueOnce(jsonResponse({ data: { publish_id: 'v_pub_url~2' }, error: ok }))
      .mockResolvedValueOnce(
        jsonResponse({
          data: { status: 'FAILED', fail_reason: 'file_format_check_failed' },
          error: ok,
        })
      );
    await expect(
      publishTikTokPost(
        'token',
        { text: 'Clip', mediaUrls: ['https://cdn.example/clip.mov'] },
        { audited: false, fetch: fetchMock, sleep: noSleep }
      )
    ).rejects.toMatchObject({
      status: 422,
      code: 'publish_failed',
      providerMessage: 'TikTok could not publish the post: file_format_check_failed',
    });
  });

  test('stops polling after the limit with a non-retryable unconfirmed error', async () => {
    fetchMock
      .mockResolvedValueOnce(creatorInfo(['SELF_ONLY']))
      .mockResolvedValueOnce(jsonResponse({ data: { publish_id: 'v_pub_url~3' }, error: ok }))
      .mockResolvedValue(jsonResponse({ data: { status: 'PROCESSING_DOWNLOAD' }, error: ok }));
    const failure = publishTikTokPost(
      'token',
      { text: 'Clip', mediaUrls: ['https://cdn.example/clip.webm'] },
      { audited: false, fetch: fetchMock, sleep: noSleep, maxPollAttempts: 3 }
    );
    await expect(failure).rejects.toBeInstanceOf(PublishUnconfirmedError);
    await expect(failure).rejects.toMatchObject({
      retryable: false,
      code: 'PUBLISH_UNCONFIRMED',
      providerReference: 'v_pub_url~3',
    });
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  test('a status check failure after TikTok accepts the post is not retryable', async () => {
    fetchMock
      .mockResolvedValueOnce(creatorInfo(['SELF_ONLY']))
      .mockResolvedValueOnce(jsonResponse({ data: { publish_id: 'v_pub_url~4' }, error: ok }))
      .mockResolvedValueOnce(
        jsonResponse({ error: { code: 'internal_error', message: 'boom' } }, 500)
      );
    const failure = publishTikTokPost(
      'token',
      { text: 'Clip', mediaUrls: ['https://cdn.example/clip.webm'] },
      { audited: false, fetch: fetchMock, sleep: noSleep }
    );
    await expect(failure).rejects.toMatchObject({
      retryable: false,
      code: 'PUBLISH_UNCONFIRMED',
      providerReference: 'v_pub_url~4',
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  test('does not call TikTok for PNG photos', async () => {
    await expect(
      publishTikTokPost(
        'token',
        { text: 'Pic', mediaUrls: ['https://cdn.example/pic.png'] },
        { audited: true, fetch: fetchMock, sleep: noSleep }
      )
    ).rejects.toMatchObject({ status: 400, code: 'unsupported_image_format' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('carries the TikTok API error code and status', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        { error: { code: 'access_token_invalid', message: 'Token expired', log_id: 'l' } },
        401
      )
    );
    await expect(
      publishTikTokPost(
        'token',
        { text: 'Clip', mediaUrls: ['https://cdn.example/clip.mp4'] },
        { audited: true, fetch: fetchMock, sleep: noSleep }
      )
    ).rejects.toMatchObject({ status: 401, code: 'access_token_invalid' });
  });
});

describe('TikTok publisher', () => {
  const content = { text: 'Clip', mediaUrls: ['https://cdn.example/clip.mp4'] };

  test('publishes with the audit flag and reports a private post', async () => {
    const publish = jest.fn<typeof publishTikTokPost>(async () => ({
      platformPostId: 'v_pub_url~1',
      publishId: 'v_pub_url~1',
      privacy: 'SELF_ONLY',
      mediaType: 'VIDEO',
      status: 'PUBLISH_COMPLETE',
      creatorUsername: 'example_creator',
      url: 'https://www.tiktok.com/@example_creator',
    }));
    const result = await publisher.publishToTikTok('user-1', content, {
      getAccessToken: async () => 'token',
      publish,
      isAudited: () => false,
    });
    expect(publish).toHaveBeenCalledWith('token', content, { audited: false });
    expect(result).toMatchObject({
      id: 'v_pub_url~1',
      url: 'https://www.tiktok.com/@example_creator',
      privacy: 'SELF_ONLY',
      isPrivate: true,
      platformData: { privacyLevel: 'SELF_ONLY', publishId: 'v_pub_url~1' },
    });
    expect(String(result.notice)).toContain('private');
    expect(publisher.TIKTOK_MAX_LENGTH).toBe(2200);
  });

  test('posts only when the token belongs to the account the job was scheduled for', async () => {
    const publish = jest.fn<typeof publishTikTokPost>(async () => ({
      platformPostId: 'v_pub_url~1',
      publishId: 'v_pub_url~1',
      privacy: 'SELF_ONLY',
      mediaType: 'VIDEO',
      status: 'PUBLISH_COMPLETE',
      url: 'https://www.tiktok.com/',
    }));
    const getIdentity = jest.fn(async () => ({ id: 'open-id-2', name: 'Someone else' }));
    const failure = publisher.publishToTikTok(
      'user-1',
      content,
      { getAccessToken: async () => 'token', getIdentity, publish, isAudited: () => false },
      'open-id-1'
    );
    await expect(failure).rejects.toMatchObject({ response: { status: 409 } });
    expect(publish).not.toHaveBeenCalled();

    getIdentity.mockResolvedValueOnce({ id: 'open-id-1', name: 'Yolandi' });
    await publisher.publishToTikTok(
      'user-1',
      content,
      { getAccessToken: async () => 'token', getIdentity, publish, isAudited: () => false },
      'open-id-1'
    );
    expect(publish).toHaveBeenCalledTimes(1);
  });

  test.each([
    [new TikTokRequestError(400, 'access_token_invalid', 'Token expired'), 401],
    [new TikTokRequestError(400, 'rate_limit_exceeded', 'Slow down'), 429],
    [new TikTokRequestError(400, 'unsupported_image_format', 'No PNG'), 400],
    [new TikTokRequestError(422, 'publish_failed', 'Failed'), 422],
  ])('maps %p to a platform HTTP error with status %p', async (error, status) => {
    const failure = publisher.publishToTikTok('user-1', content, {
      getAccessToken: async () => 'token',
      publish: async () => {
        throw error;
      },
      isAudited: () => true,
    });
    await expect(failure).rejects.toBeInstanceOf(PlatformHttpError);
    await expect(failure).rejects.toMatchObject({
      response: { status, data: { message: error.providerMessage } },
    });
    await expect(failure).rejects.toThrow(`TikTok API error: ${status}`);
  });
});
