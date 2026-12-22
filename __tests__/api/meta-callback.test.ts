/**
 * GET /api/platforms/meta/callback reports which step failed, with Meta's
 * numeric error code, so a failed connect can be traced from the browser.
 */

import { beforeAll, beforeEach, describe, expect, jest, test } from '@jest/globals';
import '../setup';

const state = 's'.repeat(43);

jest.mock('next/headers', () => ({
  cookies: jest.fn(() => Promise.resolve({ get: () => ({ value: 'sealed-flow' }) })),
}));

jest.mock('../../lib/platforms/meta/flow', () => ({
  openMetaOAuthFlow: jest.fn(() => ({ state: 's'.repeat(43), userId: 'user-1' })),
}));

jest.mock('../../lib/platforms/x/crypto', () => ({
  safeEqual: (a: string, b: string) => a === b,
}));

// The shared next/server mock has no redirect or cookie jar. Rate limiting
// rebuilds the response, so record where each redirect pointed instead.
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

class MockMetaRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code?: number
  ) {
    super(`Meta request failed with status ${status}`);
  }
}

const mockExchangeCode = jest.fn<() => Promise<{ access_token: string }>>();
const mockExchangeLongLived = jest.fn<() => Promise<{ access_token: string }>>();
const mockPermissions = jest.fn<() => Promise<string[]>>();
const mockPages = jest.fn<() => Promise<unknown[]>>();
jest.mock('../../lib/platforms/meta/oauth', () => ({
  exchangeMetaAuthorizationCode: () => mockExchangeCode(),
  exchangeMetaLongLivedToken: () => mockExchangeLongLived(),
  fetchMetaGrantedPermissions: () => mockPermissions(),
  fetchMetaPages: () => mockPages(),
  getMetaOAuthConfig: () => ({
    redirectUri: 'https://omnipost.example.com/api/platforms/meta/callback',
  }),
  META_CALLBACK_PATH: '/api/platforms/meta/callback',
  META_OAUTH_FLOW_COOKIE: 'omnipost-meta-oauth-flow',
  MetaRequestError: MockMetaRequestError,
}));

const mockSave = jest.fn<() => Promise<void>>();
jest.mock('../../lib/platforms/meta/repository', () => ({
  chooseMetaPage: (pages: unknown[]) => pages[0] ?? null,
  saveMetaAccounts: () => mockSave(),
}));

type Handler = (request: Request) => Promise<Response>;
let GET: Handler;

function callback(query: string): Request {
  return {
    method: 'GET',
    url: `https://omnipost.example.com/api/platforms/meta/callback?${query}`,
    headers: { get: (name: string) => (name === 'x-forwarded-for' ? '203.0.113.20' : null) },
  } as unknown as Request;
}

/** Where the callback sent the browser, as the outcome and Meta's code. */
function outcome() {
  const location = new URL(String(mockRedirect.mock.calls.at(-1)?.[0]));
  return {
    outcome: location.searchParams.get('metaConnection'),
    code: location.searchParams.get('metaCode'),
  };
}

describe('GET /api/platforms/meta/callback', () => {
  beforeAll(async () => {
    const mod = await import('../../app/api/platforms/meta/callback/route');
    GET = mod.GET as Handler;
  });

  beforeEach(() => {
    mockRedirect.mockClear();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockExchangeCode.mockReset().mockResolvedValue({ access_token: 'short' });
    mockExchangeLongLived.mockReset().mockResolvedValue({ access_token: 'long' });
    mockPermissions
      .mockReset()
      .mockResolvedValue(['pages_show_list', 'pages_manage_posts', 'business_management']);
    mockPages.mockReset().mockResolvedValue([{ id: 'p1', name: 'Page', accessToken: 't' }]);
    mockSave.mockReset().mockResolvedValue(undefined);
  });

  test('connects when every step succeeds', async () => {
    await GET(callback(`code=abc&state=${state}`));
    expect(outcome()).toEqual({ outcome: 'connected', code: null });
  });

  test("names the token step and Meta's code when the exchange fails", async () => {
    mockExchangeCode.mockRejectedValue(new MockMetaRequestError(400, 100));
    await GET(callback(`code=abc&state=${state}`));
    expect(outcome()).toEqual({ outcome: 'token_failed', code: '100' });
  });

  test('names the Pages step when reading Pages fails', async () => {
    mockPages.mockRejectedValue(new MockMetaRequestError(400, 200));
    await GET(callback(`code=abc&state=${state}`));
    expect(outcome()).toEqual({ outcome: 'pages_failed', code: '200' });
  });

  test('names the save step without a code when storing the connection fails', async () => {
    mockSave.mockRejectedValue(Object.assign(new Error('database unavailable'), { code: 'P1001' }));
    await GET(callback(`code=abc&state=${state}`));
    expect(outcome()).toEqual({ outcome: 'save_failed', code: null });
  });

  test("passes on the login dialog's own error code", async () => {
    await GET(callback(`error=access_denied&error_reason=other&error_code=200&state=${state}`));
    expect(outcome()).toEqual({ outcome: 'dialog_failed', code: '200' });
  });

  test('keeps a refusal as cancelled', async () => {
    await GET(callback(`error=access_denied&error_reason=user_denied&state=${state}`));
    expect(outcome()).toEqual({ outcome: 'denied', code: null });
  });
});
