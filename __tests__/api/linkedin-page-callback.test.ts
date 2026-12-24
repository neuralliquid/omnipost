/**
 * GET /api/platforms/linkedin-page/callback keeps a login only when it can post
 * as a Page, and gives any other login back to LinkedIn.
 */

import { beforeAll, beforeEach, describe, expect, jest, test } from '@jest/globals';
import '../setup';

const state = 's'.repeat(43);

jest.mock('next/headers', () => ({
  cookies: jest.fn(() => Promise.resolve({ get: () => ({ value: 'sealed-flow' }) })),
}));
jest.mock('../../lib/platforms/x/crypto', () => ({
  safeEqual: (a: string, b: string) => a === b,
}));

// Rate limiting rebuilds the response, so record where each redirect pointed.
const mockRedirect = jest.fn((url: URL) => ({
  status: 307,
  url: String(url),
  headers: new Headers(),
  cookies: { set: jest.fn() },
}));
jest.mock('next/server', () => ({
  NextResponse: {
    redirect: (url: URL) => mockRedirect(url),
    json: jest.fn(
      (data: unknown, init?: ResponseInit) =>
        new Response(JSON.stringify(data), { status: init?.status ?? 200 })
    ),
  },
}));

const mockExchange = jest.fn<() => Promise<{ access_token: string; scope: string }>>();
const mockRevoke = jest.fn<() => Promise<void>>();
const mockListPages = jest.fn<() => Promise<{ id: string; name: string }[]>>();
const mockSave = jest.fn<() => Promise<string>>();
let mockEnabled = true;

jest.mock('../../lib/platforms/linkedin/flow', () => ({
  openLinkedInOAuthFlow: () => ({ state: 's'.repeat(43), userId: 'user-1', baseline: null }),
}));
jest.mock('../../lib/platforms/linkedin/oauth', () => ({
  exchangeLinkedInAuthorizationCode: () => mockExchange(),
  revokeLinkedInToken: () => mockRevoke(),
  LinkedInRequestError: class extends Error {},
}));
jest.mock('../../lib/platforms/linkedin/pages', () => ({
  canPostAsPage: ({ scope }: { scope: string }) => scope.includes('w_organization_social'),
  getLinkedInPageOAuthConfig: () => ({ redirectUri: 'https://omnipost.example.com/callback' }),
  isLinkedInPagesEnabled: () => mockEnabled,
  LINKEDIN_PAGE_CALLBACK_PATH: '/api/platforms/linkedin-page/callback',
  LINKEDIN_PAGE_FLOW_PURPOSE: 'linkedin-page-oauth-flow',
  LINKEDIN_PAGE_OAUTH_FLOW_COOKIE: 'linkedin-page-flow',
  listLinkedInPages: () => mockListPages(),
}));
jest.mock('../../lib/platforms/linkedin/page-repository', () => ({
  saveLinkedInPageLogin: () => mockSave(),
}));

let GET: (request: Request) => Promise<Response>;

const request = () =>
  ({
    method: 'GET',
    url: `https://omnipost.example.com/api/platforms/linkedin-page/callback?code=c&state=${state}`,
    headers: { get: (name: string) => (name === 'x-forwarded-for' ? '203.0.113.31' : null) },
  }) as unknown as Request;

const outcome = () =>
  new URL(String(mockRedirect.mock.calls.at(-1)?.[0])).searchParams.get('linkedinPageConnection');

describe('LinkedIn Page callback', () => {
  beforeAll(async () => {
    const route = await import('../../app/api/platforms/linkedin-page/callback/route');
    GET = route.GET as unknown as typeof GET;
  });

  beforeEach(() => {
    mockEnabled = true;
    mockRedirect.mockClear();
    mockExchange
      .mockReset()
      .mockResolvedValue({ access_token: 'token', scope: 'w_organization_social' });
    mockRevoke.mockReset().mockResolvedValue();
    mockListPages.mockReset().mockResolvedValue([{ id: '20', name: 'Acme' }]);
    mockSave.mockReset().mockResolvedValue('connected');
  });

  test('reports what saving came to', async () => {
    await GET(request());
    expect(outcome()).toBe('connected');
    mockSave.mockResolvedValue('choose_page');
    await GET(request());
    expect(outcome()).toBe('choose_page');
    expect(mockRevoke).not.toHaveBeenCalled();
  });

  test('gives back a login without the posting permission', async () => {
    mockExchange.mockResolvedValue({ access_token: 'token', scope: 'rw_organization_admin' });
    await GET(request());
    expect(outcome()).toBe('page_permission');
    expect(mockRevoke).toHaveBeenCalledTimes(1);
    expect(mockSave).not.toHaveBeenCalled();
  });

  test('gives back a login with no Page to post as', async () => {
    mockListPages.mockResolvedValue([]);
    await GET(request());
    expect(outcome()).toBe('no_linkedin_page');
    expect(mockRevoke).toHaveBeenCalledTimes(1);
    expect(mockSave).not.toHaveBeenCalled();
  });

  test('gives back a login when the Pages could not be read', async () => {
    mockListPages.mockRejectedValue(new Error('unavailable'));
    await GET(request());
    expect(outcome()).toBe('pages_failed');
    expect(mockRevoke).toHaveBeenCalledTimes(1);
  });

  test('does nothing while Page posting is off', async () => {
    mockEnabled = false;
    const response = await GET(request());
    expect(response.status).toBe(400);
    expect(mockExchange).not.toHaveBeenCalled();
  });
});
