/**
 * X, LinkedIn and TikTok callbacks share one body, so each reports the step
 * that failed, revokes a token it was just issued, and tells a cancel apart
 * from a login error, in the same way.
 */

import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import '../setup';

const state = 's'.repeat(43);
const flow = { state, userId: 'user-1', verifier: 'v'.repeat(43), baseline: null };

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

// Shaped like each platform's own error: X and LinkedIn keep the code in
// oauthError, TikTok in code.
class MockXError extends Error {
  constructor(
    readonly status: number,
    readonly oauthError?: string
  ) {
    super(`X request failed with status ${status}`);
  }
}
class MockLinkedInError extends Error {
  constructor(
    readonly status: number,
    readonly oauthError?: string
  ) {
    super(`LinkedIn request failed with status ${status}`);
  }
}
class MockTikTokError extends Error {
  constructor(
    readonly status: number,
    readonly code?: string
  ) {
    super(`TikTok request failed with status ${status}`);
  }
}

const mockExchange = jest.fn<() => Promise<{ access_token: string; refresh_token?: string }>>();
const mockIdentity = jest.fn<() => Promise<{ id: string; name: string; username: string }>>();
const mockRevoke = jest.fn<() => Promise<void>>();
const mockSave = jest.fn<() => Promise<void>>();
const redirectUri = { redirectUri: 'https://omnipost.example.com/callback' };

jest.mock('../../lib/platforms/x/flow', () => ({ openXOAuthFlow: () => flow }));
jest.mock('../../lib/platforms/x/oauth', () => ({
  exchangeAuthorizationCode: () => mockExchange(),
  fetchXIdentity: () => mockIdentity(),
  revokeXToken: () => mockRevoke(),
  getXOAuthConfig: () => redirectUri,
  X_OAUTH_FLOW_COOKIE: 'x-flow',
  XOAuthTokenRequestError: MockXError,
}));
jest.mock('../../lib/platforms/x/repository', () => ({ saveXAccount: () => mockSave() }));

jest.mock('../../lib/platforms/linkedin/flow', () => ({ openLinkedInOAuthFlow: () => flow }));
jest.mock('../../lib/platforms/linkedin/oauth', () => ({
  exchangeLinkedInAuthorizationCode: () => mockExchange(),
  fetchLinkedInIdentity: () => mockIdentity(),
  revokeLinkedInToken: () => mockRevoke(),
  getLinkedInOAuthConfig: () => redirectUri,
  LINKEDIN_CALLBACK_PATH: '/api/platforms/linkedin/callback',
  LINKEDIN_OAUTH_FLOW_COOKIE: 'linkedin-flow',
  LinkedInRequestError: MockLinkedInError,
}));
jest.mock('../../lib/platforms/linkedin/repository', () => ({
  saveLinkedInAccount: () => mockSave(),
}));

jest.mock('../../lib/platforms/tiktok/flow', () => ({ openTikTokOAuthFlow: () => flow }));
jest.mock('../../lib/platforms/tiktok/oauth', () => ({
  exchangeTikTokAuthorizationCode: () => mockExchange(),
  fetchTikTokIdentity: () => mockIdentity(),
  revokeTikTokToken: () => mockRevoke(),
  getTikTokOAuthConfig: () => redirectUri,
  TIKTOK_CALLBACK_PATH: '/api/platforms/tiktok/callback',
  TIKTOK_OAUTH_FLOW_COOKIE: 'tiktok-flow',
  TikTokRequestError: MockTikTokError,
}));
jest.mock('../../lib/platforms/tiktok/repository', () => ({
  saveTikTokAccount: () => mockSave(),
}));

type Handler = (request: Request) => Promise<Response>;

const platforms = [
  {
    key: 'x',
    connected: 'success',
    denial: 'access_denied',
    providerError: (status: number, code?: string) => new MockXError(status, code),
  },
  {
    key: 'linkedin',
    connected: 'success',
    denial: 'user_cancelled_login',
    providerError: (status: number, code?: string) => new MockLinkedInError(status, code),
  },
  {
    key: 'tiktok',
    connected: 'connected',
    denial: 'access_denied',
    providerError: (status: number, code?: string) => new MockTikTokError(status, code),
  },
];

function callback(key: string, query: string): Request {
  return {
    method: 'GET',
    url: `https://omnipost.example.com/api/platforms/${key}/callback?${query}`,
    headers: { get: (name: string) => (name === 'x-forwarded-for' ? '203.0.113.21' : null) },
  } as unknown as Request;
}

function outcome(key: string) {
  const location = new URL(String(mockRedirect.mock.calls.at(-1)?.[0]));
  return {
    outcome: location.searchParams.get(`${key}Connection`),
    code: location.searchParams.get(`${key}Code`),
  };
}

describe.each(platforms)(
  'GET /api/platforms/$key/callback',
  ({ key, connected, denial, providerError }) => {
    let GET: Handler;

    beforeEach(async () => {
      GET = (await import(`../../app/api/platforms/${key}/callback/route`)).GET as Handler;
      mockRedirect.mockClear();
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
      jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      mockExchange.mockReset().mockResolvedValue({ access_token: 'access' });
      mockIdentity.mockReset().mockResolvedValue({ id: '1', name: 'Name', username: 'name' });
      mockRevoke.mockReset().mockResolvedValue(undefined);
      mockSave.mockReset().mockResolvedValue(undefined);
    });

    test('connects when every step succeeds, without revoking', async () => {
      await GET(callback(key, `code=abc&state=${state}`));
      expect(outcome(key)).toEqual({ outcome: connected, code: null });
      expect(mockRevoke).not.toHaveBeenCalled();
    });

    test("names the token step and the platform's code", async () => {
      mockExchange.mockRejectedValue(providerError(400, 'invalid_grant'));
      await GET(callback(key, `code=abc&state=${state}`));
      expect(outcome(key)).toEqual({ outcome: 'token_failed', code: 'invalid_grant' });
      expect(mockRevoke).not.toHaveBeenCalled();
    });

    test('names the profile step and revokes the new token', async () => {
      mockIdentity.mockRejectedValue(providerError(401));
      await GET(callback(key, `code=abc&state=${state}`));
      expect(outcome(key)).toEqual({ outcome: 'profile_failed', code: null });
      expect(mockRevoke).toHaveBeenCalledTimes(1);
    });

    test('names the save step even when revoking fails too', async () => {
      mockSave.mockRejectedValue(new Error('database unavailable'));
      mockRevoke.mockRejectedValue(new Error('revoke failed'));
      await GET(callback(key, `code=abc&state=${state}`));
      expect(outcome(key)).toEqual({ outcome: 'save_failed', code: null });
    });

    test("doesn't label a database error's code as the platform's", async () => {
      mockSave.mockRejectedValue(
        Object.assign(new Error("Can't reach database"), { code: 'P1001' })
      );
      await GET(callback(key, `code=abc&state=${state}`));
      expect(outcome(key)).toEqual({ outcome: 'save_failed', code: null });
    });

    test('keeps a refusal as cancelled', async () => {
      await GET(callback(key, `error=${denial}&state=${state}`));
      expect(outcome(key)).toEqual({ outcome: 'denied', code: null });
    });

    test("passes on the login dialog's own error", async () => {
      await GET(callback(key, `error=invalid_scope&state=${state}`));
      expect(outcome(key)).toEqual({ outcome: 'dialog_failed', code: 'invalid_scope' });
    });

    test('treats a state mismatch as an expired request', async () => {
      await GET(callback(key, `code=abc&state=${'t'.repeat(43)}`));
      expect(outcome(key)).toEqual({ outcome: 'invalid', code: null });
      expect(mockExchange).not.toHaveBeenCalled();
    });
  }
);
