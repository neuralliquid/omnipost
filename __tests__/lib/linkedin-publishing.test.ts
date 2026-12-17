import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { openLinkedInOAuthFlow, sealLinkedInOAuthFlow } from '../../lib/platforms/linkedin/flow';
import {
  createLinkedInAuthorizationRequest,
  exchangeLinkedInAuthorizationCode,
  fetchLinkedInIdentity,
  isLinkedInOAuthClientConfigured,
  LinkedInRequestError,
} from '../../lib/platforms/linkedin/oauth';
import {
  linkedInApiVersion,
  publishLinkedInMemberPost,
  toLinkedInCommentary,
} from '../../lib/platforms/linkedin/posts';
import { LinkedInAdapter, PlatformHttpError } from '../../lib/scheduler/adapters';

const originalEnvironment = { ...process.env };
const fetchMock = jest.fn<typeof fetch>();

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    json: async () => body,
  } as Response;
}

function setNodeEnv(value: string) {
  Object.defineProperty(process.env, 'NODE_ENV', { value, configurable: true, writable: true });
}

beforeEach(() => {
  process.env.PLATFORM_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
  process.env.LINKEDIN_CLIENT_ID = 'li-client';
  process.env.LINKEDIN_CLIENT_SECRET = 'li-secret';
  process.env.LINKEDIN_OAUTH_REDIRECT_URI =
    'https://omnipost.example/api/platforms/linkedin/callback';
  delete process.env.LINKEDIN_API_VERSION;
  global.fetch = fetchMock;
  fetchMock.mockReset();
});

afterEach(() => {
  process.env = { ...originalEnvironment };
});

describe('LinkedIn OAuth', () => {
  test('is configured only with a client id, secret and the callback path', () => {
    expect(isLinkedInOAuthClientConfigured()).toBe(true);
    process.env.LINKEDIN_OAUTH_REDIRECT_URI = 'https://omnipost.example/elsewhere';
    expect(isLinkedInOAuthClientConfigured()).toBe(false);
    process.env.LINKEDIN_OAUTH_REDIRECT_URI =
      'https://omnipost.example/api/platforms/linkedin/callback';
    delete process.env.LINKEDIN_CLIENT_SECRET;
    expect(isLinkedInOAuthClientConfigured()).toBe(false);
  });

  test('asks for member posting and sign-in scopes with a state value', () => {
    const request = createLinkedInAuthorizationRequest();
    const url = new URL(request.authorizationUrl);
    expect(url.origin + url.pathname).toBe('https://www.linkedin.com/oauth/v2/authorization');
    expect(url.searchParams.get('scope')).toBe('openid profile w_member_social');
    expect(url.searchParams.get('state')).toBe(request.state);
    expect(request.state.length).toBeGreaterThanOrEqual(32);
  });

  test('seals the flow state and rejects it once expired', () => {
    const sealed = sealLinkedInOAuthFlow({
      state: 's'.repeat(40),
      userId: 'user-1',
      expiresAt: Date.now() + 60_000,
      baseline: null,
    });
    expect(openLinkedInOAuthFlow(sealed)?.userId).toBe('user-1');
    expect(
      openLinkedInOAuthFlow(
        sealLinkedInOAuthFlow({
          state: 's'.repeat(40),
          userId: 'u',
          expiresAt: Date.now() - 1,
          baseline: null,
        })
      )
    ).toBeNull();
    expect(openLinkedInOAuthFlow('tampered')).toBeNull();
  });

  test('exchanges the code with the client secret in the form body', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ access_token: 'token', expires_in: 5_184_000, scope: 'w_member_social' })
    );
    const tokens = await exchangeLinkedInAuthorizationCode('code-1');
    expect(tokens.access_token).toBe('token');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://www.linkedin.com/oauth/v2/accessToken');
    const body = init?.body as URLSearchParams;
    expect(body.get('client_secret')).toBe('li-secret');
    expect(body.get('redirect_uri')).toBe(
      'https://omnipost.example/api/platforms/linkedin/callback'
    );
  });

  test('reports a refused code exchange with its OAuth error', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'invalid_request' }, 400));
    await expect(exchangeLinkedInAuthorizationCode('bad')).rejects.toMatchObject({
      status: 400,
      oauthError: 'invalid_request',
    });
  });

  test('reads the member id and name from userinfo', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ sub: 'abc123', name: 'Test Member' }));
    await expect(fetchLinkedInIdentity('token')).resolves.toEqual({
      id: 'abc123',
      name: 'Test Member',
    });
  });
});

describe('LinkedIn posts', () => {
  test('escapes little-text markup and keeps hashtags', () => {
    expect(toLinkedInCommentary('Stories (ages 3-5) for kids_first! #ReadTogether')).toBe(
      'Stories \\(ages 3-5\\) for kids\\_first! {hashtag|\\#|ReadTogether}'
    );
    expect(toLinkedInCommentary('See https://example.com/#pricing and #Stories')).toBe(
      'See https://example.com/\\#pricing and {hashtag|\\#|Stories}'
    );
    expect(toLinkedInCommentary('Visit https://example.com/a?b=1')).toBe(
      'Visit https://example.com/a?b=1'
    );
  });

  test('uses a configured API version only when it is YYYYMM', () => {
    expect(linkedInApiVersion()).toMatch(/^\d{6}$/);
    process.env.LINKEDIN_API_VERSION = '202701';
    expect(linkedInApiVersion()).toBe('202701');
    process.env.LINKEDIN_API_VERSION = 'latest';
    expect(linkedInApiVersion()).not.toBe('latest');
  });

  test('posts to the member feed and returns the post URL', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(null, 201, { 'x-restli-id': 'urn:li:share:7000' })
    );
    const result = await publishLinkedInMemberPost({
      accessToken: 'token',
      memberId: 'abc123',
      text: 'Hello',
    });
    expect(result).toEqual({
      id: 'urn:li:share:7000',
      url: 'https://www.linkedin.com/feed/update/urn:li:share:7000',
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.linkedin.com/rest/posts');
    const headers = init?.headers as Record<string, string>;
    expect(headers['X-Restli-Protocol-Version']).toBe('2.0.0');
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({
      author: 'urn:li:person:abc123',
      commentary: 'Hello',
      visibility: 'PUBLIC',
      lifecycleState: 'PUBLISHED',
    });
  });

  test('treats an accepted post without an id as unconfirmed, not retryable', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(null, 201));
    await expect(
      publishLinkedInMemberPost({ accessToken: 't', memberId: 'm', text: 'Hi' })
    ).rejects.toMatchObject({ code: 'PUBLISH_UNCONFIRMED', retryable: false });
  });

  test('carries LinkedIn error status and message', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ message: 'Duplicate post' }, 422));
    await expect(
      publishLinkedInMemberPost({ accessToken: 't', memberId: 'm', text: 'Hi' })
    ).rejects.toMatchObject({ status: 422, providerMessage: 'Duplicate post' });
  });
});

describe('LinkedIn adapter', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  afterEach(() => setNodeEnv(originalNodeEnv ?? 'test'));

  test('publishes as the job owner in production with hashtags added', async () => {
    setNodeEnv('production');
    const resolveAccount = jest.fn(async () => ({
      accessToken: 'token',
      memberId: 'abc123',
      accountId: 'acct-1',
      accountUpdatedAt: new Date(0),
    }));
    const publishPost = jest.fn(async () => ({
      id: 'urn:li:share:1',
      url: 'https://www.linkedin.com/feed/update/urn:li:share:1',
    }));
    const adapter = new LinkedInAdapter(resolveAccount, publishPost);

    const result = await adapter.publish(
      { text: 'New story', hashtags: ['ReadTogether'] },
      { userId: 'user-1' }
    );
    expect(resolveAccount).toHaveBeenCalledWith('user-1');
    expect(publishPost).toHaveBeenCalledWith({
      accessToken: 'token',
      memberId: 'abc123',
      text: 'New story\n\n#ReadTogether',
    });
    expect(result.url).toBe('https://www.linkedin.com/feed/update/urn:li:share:1');
  });

  test('does not publish when a different member is connected than at scheduling', async () => {
    setNodeEnv('production');
    const publishPost = jest.fn(async () => ({
      id: 'urn:li:share:2',
      url: 'https://example.test',
    }));
    const adapter = new LinkedInAdapter(
      async () => ({
        accessToken: 'token',
        memberId: 'member-b',
        accountId: 'acct-1',
        accountUpdatedAt: new Date(0),
      }),
      publishPost
    );

    await expect(
      adapter.publish({ text: 'New story' }, { userId: 'user-1', targetAccountId: 'member-a' })
    ).rejects.toMatchObject({ code: 'ACCOUNT_CHANGED', retryable: false });
    expect(publishPost).not.toHaveBeenCalled();
  });

  test('requires the job owner in production', async () => {
    setNodeEnv('production');
    const adapter = new LinkedInAdapter(
      async () => ({
        accessToken: 't',
        memberId: 'm',
        accountId: 'acct-1',
        accountUpdatedAt: new Date(0),
      }),
      async () => ({ id: 'urn:li:share:1', url: 'https://www.linkedin.com/feed/update/x' })
    );
    await expect(adapter.publish({ text: 'x' })).rejects.toThrow('account owner');
  });

  test('turns LinkedIn errors into scheduler HTTP errors', async () => {
    setNodeEnv('production');
    const adapter = new LinkedInAdapter(
      async () => ({
        accessToken: 't',
        memberId: 'm',
        accountId: 'acct-1',
        accountUpdatedAt: new Date(0),
      }),
      async () => {
        throw new LinkedInRequestError(429, undefined, 'Too many requests');
      }
    );
    const failure = adapter.publish({ text: 'x' }, { userId: 'user-1' });
    await expect(failure).rejects.toBeInstanceOf(PlatformHttpError);
    await expect(failure).rejects.toMatchObject({ response: { status: 429 } });
  });

  test('marks the stored authorization expired when LinkedIn rejects the token', async () => {
    setNodeEnv('production');
    const account = {
      accessToken: 't',
      memberId: 'm',
      accountId: 'acct-1',
      accountUpdatedAt: new Date(0),
    };
    const markRejected = jest.fn(async () => true);
    const adapter = new LinkedInAdapter(
      async () => account,
      async () => {
        throw new LinkedInRequestError(401, undefined, 'Invalid access token');
      },
      markRejected
    );
    await expect(adapter.publish({ text: 'x' }, { userId: 'user-1' })).rejects.toMatchObject({
      response: { status: 401 },
    });
    expect(markRejected).toHaveBeenCalledWith(account);
  });

  test('rejects posts with media instead of dropping it', async () => {
    const publishPost = jest.fn(async () => ({ id: 'urn:li:share:1', url: 'https://x' }));
    const adapter = new LinkedInAdapter(async () => {
      throw new Error('not reached');
    }, publishPost);
    const content = { text: 'x', mediaUrls: ['https://cdn.example.com/a.jpg'] };
    expect(adapter.validateContent(content).valid).toBe(false);
    await expect(adapter.publish(content, { userId: 'user-1' })).rejects.toMatchObject({
      response: { status: 400 },
    });
    expect(publishPost).not.toHaveBeenCalled();
  });

  test('rejects posts whose hashtags push them past 3000 characters', () => {
    const adapter = new LinkedInAdapter();
    const content = { text: 'a'.repeat(2995), hashtags: ['launch', 'product'] };

    expect(adapter.formatContent(content).length).toBeGreaterThan(3000);
    const result = adapter.validateContent(content);
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual([
      expect.stringContaining('exceeds maximum length of 3000 characters'),
    ]);
    expect(adapter.validateContent({ text: 'a'.repeat(2980), hashtags: ['launch'] }).valid).toBe(
      true
    );
  });

  test('reports over-long text once, not again for its hashtags', () => {
    const result = new LinkedInAdapter().validateContent({
      text: 'a'.repeat(3001),
      hashtags: ['launch'],
    });
    expect(result.valid).toBe(false);
    expect(result.errors).toHaveLength(1);
  });
});
