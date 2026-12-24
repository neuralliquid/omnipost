import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import {
  aiImportPlatforms,
  campaignDraftJsonSchema,
  campaignImportInstructions,
} from '../../lib/campaigns/ai-import';
import { openLinkedInOAuthFlow, sealLinkedInOAuthFlow } from '../../lib/platforms/linkedin/flow';
import {
  createLinkedInAuthorizationRequest,
  isLinkedInOAuthClientConfigured,
  LinkedInRequestError,
} from '../../lib/platforms/linkedin/oauth';
import {
  canPostAsPage,
  getLinkedInPageOAuthConfig,
  isLinkedInPagesEnabled,
  LINKEDIN_PAGE_FLOW_PURPOSE,
  LINKEDIN_PAGE_OAUTH_SCOPES,
  listLinkedInPages,
} from '../../lib/platforms/linkedin/pages';
import { publishLinkedInPagePost } from '../../lib/platforms/linkedin/posts';
import { getPublishReadiness } from '../../lib/platforms/readiness';
import { getAdapter, LinkedInPageAdapter } from '../../lib/scheduler/adapters';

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
  process.env.LINKEDIN_PAGES_ENABLED = 'true';
  process.env.LINKEDIN_PAGES_CLIENT_ID = 'pages-client';
  process.env.LINKEDIN_PAGES_CLIENT_SECRET = 'pages-secret';
  process.env.LINKEDIN_PAGES_OAUTH_REDIRECT_URI =
    'https://omnipost.example/api/platforms/linkedin-page/callback';
  delete process.env.LINKEDIN_CLIENT_ID;
  delete process.env.LINKEDIN_CLIENT_SECRET;
  global.fetch = fetchMock;
  fetchMock.mockReset();
});

afterEach(() => {
  process.env = { ...originalEnvironment };
});

describe('switching LinkedIn Page posting on', () => {
  test('stays off without the switch, even with keys', () => {
    expect(isLinkedInPagesEnabled()).toBe(true);
    process.env.LINKEDIN_PAGES_ENABLED = 'false';
    expect(isLinkedInPagesEnabled()).toBe(false);
    delete process.env.LINKEDIN_PAGES_ENABLED;
    expect(isLinkedInPagesEnabled()).toBe(false);
  });

  test('stays off without its own keys, and never borrows the profile app', () => {
    process.env.LINKEDIN_CLIENT_ID = 'profile-client';
    process.env.LINKEDIN_CLIENT_SECRET = 'profile-secret';
    delete process.env.LINKEDIN_PAGES_CLIENT_SECRET;
    expect(isLinkedInPagesEnabled()).toBe(false);
  });

  test('leaves the profile connection alone', () => {
    expect(isLinkedInOAuthClientConfigured()).toBe(false);
  });

  test('refuses to schedule while it is off', async () => {
    process.env.LINKEDIN_PAGES_ENABLED = 'false';
    await expect(getPublishReadiness('user-1', 'linkedin-page')).resolves.toMatchObject({
      canPublish: false,
      reason: 'unconfigured',
    });
  });

  test('offers Pages to the campaign import only while it is on', () => {
    expect(aiImportPlatforms()).toContain('linkedin-page');
    expect(campaignImportInstructions(aiImportPlatforms())).toContain('linkedin-page 3000');

    process.env.LINKEDIN_PAGES_ENABLED = 'false';
    expect(aiImportPlatforms()).not.toContain('linkedin-page');
    expect(aiImportPlatforms()).toContain('linkedin');
    expect(JSON.stringify(campaignDraftJsonSchema(aiImportPlatforms()))).not.toContain(
      'linkedin-page'
    );
    expect(campaignImportInstructions(aiImportPlatforms())).not.toContain('linkedin-page');
  });
});

describe('LinkedIn Page login', () => {
  test('uses the Pages app and asks only to list and post to Pages', () => {
    const request = createLinkedInAuthorizationRequest(
      getLinkedInPageOAuthConfig(),
      LINKEDIN_PAGE_OAUTH_SCOPES
    );
    const url = new URL(request.authorizationUrl);
    expect(url.searchParams.get('client_id')).toBe('pages-client');
    expect(url.searchParams.get('scope')).toBe('rw_organization_admin w_organization_social');
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://omnipost.example/api/platforms/linkedin-page/callback'
    );
  });

  test('keeps profile and Page logins apart', () => {
    const payload = {
      state: 's'.repeat(40),
      userId: 'user-1',
      expiresAt: Date.now() + 60_000,
      baseline: null,
    };
    const pageFlow = sealLinkedInOAuthFlow(payload, LINKEDIN_PAGE_FLOW_PURPOSE);
    expect(openLinkedInOAuthFlow(pageFlow, LINKEDIN_PAGE_FLOW_PURPOSE)?.userId).toBe('user-1');
    expect(openLinkedInOAuthFlow(pageFlow)).toBeNull();
    expect(
      openLinkedInOAuthFlow(sealLinkedInOAuthFlow(payload), LINKEDIN_PAGE_FLOW_PURPOSE)
    ).toBeNull();
  });

  test('notices when the posting permission was left out', () => {
    expect(canPostAsPage({ scope: 'rw_organization_admin,w_organization_social' })).toBe(true);
    expect(canPostAsPage({ scope: 'rw_organization_admin' })).toBe(false);
    expect(canPostAsPage({})).toBe(true);
  });
});

describe('listing LinkedIn Pages', () => {
  const role = (organization: string, name: string) => ({
    role: name,
    organization,
    roleAssignee: 'urn:li:person:abc',
    state: 'APPROVED',
  });

  test('lists each Page the person can post as once, by name', async () => {
    fetchMock.mockImplementation(async input => {
      const url = String(input);
      if (url.includes('organizationAcls')) {
        return jsonResponse({
          elements: [
            role('urn:li:organization:20', 'ADMINISTRATOR'),
            role('urn:li:organization:20', 'CONTENT_ADMINISTRATOR'),
            role('urn:li:organization:10', 'CONTENT_ADMINISTRATOR'),
            role('urn:li:organization:30', 'ANALYST'),
            role('urn:li:organizationBrand:40', 'ADMINISTRATOR'),
          ],
        });
      }
      return url.endsWith('/organizations/20')
        ? jsonResponse({ localizedName: 'Acme' })
        : jsonResponse({}, 403);
    });

    await expect(listLinkedInPages('token')).resolves.toEqual([
      { id: '20', name: 'Acme' },
      { id: '10', name: 'LinkedIn Page 10' },
    ]);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(
      'https://api.linkedin.com/rest/organizationAcls?q=roleAssignee&state=APPROVED&count=100'
    );
    const headers = init?.headers as Record<string, string>;
    expect(headers['LinkedIn-Version']).toMatch(/^\d{6}$/);
    expect(headers['X-Restli-Protocol-Version']).toBe('2.0.0');
  });

  test('reports a refused list instead of an empty one', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({}, 403));
    await expect(listLinkedInPages('token')).rejects.toBeInstanceOf(LinkedInRequestError);
  });
});

describe('posting as a LinkedIn Page', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  afterEach(() => setNodeEnv(originalNodeEnv ?? 'test'));

  const account = {
    accessToken: 'page-token',
    memberId: '20',
    accountId: 'acct-9',
    accountUpdatedAt: new Date(0),
  };
  const posted = async () => ({ id: 'urn:li:share:1', url: 'https://www.linkedin.com/feed/x' });

  test('writes the Page, not the person, as the author', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(null, 201, { 'x-restli-id': 'urn:li:share:7001' })
    );
    await expect(
      publishLinkedInPagePost({ accessToken: 'page-token', pageId: '20', text: 'We launched' })
    ).resolves.toMatchObject({ id: 'urn:li:share:7001' });
    const [, init] = fetchMock.mock.calls[0];
    expect(JSON.parse(String(init?.body))).toMatchObject({
      author: 'urn:li:organization:20',
      commentary: 'We launched',
    });
  });

  test('publishes a scheduled post through the Page connection', async () => {
    setNodeEnv('production');
    const resolvePage = jest.fn(async () => account);
    const publish = jest.fn(posted);
    const adapter = new LinkedInPageAdapter(resolvePage, publish);

    await adapter.publish(
      { text: 'We launched', hashtags: ['News'] },
      { userId: 'user-1', targetAccountId: '20' }
    );
    expect(resolvePage).toHaveBeenCalledWith('user-1');
    expect(publish).toHaveBeenCalledWith({
      accessToken: 'page-token',
      pageId: '20',
      text: 'We launched\n\n#News',
    });
  });

  test('does not publish after another Page was chosen', async () => {
    setNodeEnv('production');
    const publish = jest.fn(posted);
    const adapter = new LinkedInPageAdapter(async () => account, publish);
    await expect(
      adapter.publish({ text: 'x' }, { userId: 'user-1', targetAccountId: '10' })
    ).rejects.toMatchObject({ code: 'ACCOUNT_CHANGED', retryable: false });
    expect(publish).not.toHaveBeenCalled();
  });

  test('does not publish once it is switched off', async () => {
    setNodeEnv('production');
    process.env.LINKEDIN_PAGES_ENABLED = 'false';
    const publish = jest.fn(posted);
    const adapter = new LinkedInPageAdapter(async () => account, publish);
    await expect(adapter.publish({ text: 'x' }, { userId: 'user-1' })).rejects.toMatchObject({
      response: { status: 403 },
    });
    expect(publish).not.toHaveBeenCalled();
  });

  test('asks for a reconnect when LinkedIn rejects the login', async () => {
    setNodeEnv('production');
    const markRejected = jest.fn(async () => true);
    const adapter = new LinkedInPageAdapter(
      async () => account,
      async () => {
        throw new LinkedInRequestError(401);
      },
      markRejected
    );
    await expect(adapter.publish({ text: 'x' }, { userId: 'user-1' })).rejects.toMatchObject({
      response: { status: 401 },
    });
    expect(markRejected).toHaveBeenCalledWith(account);
  });

  test('is registered beside the profile adapter', () => {
    expect(getAdapter('linkedin-page')).toBeInstanceOf(LinkedInPageAdapter);
    expect(getAdapter('linkedin')).not.toBeInstanceOf(LinkedInPageAdapter);
  });
});
