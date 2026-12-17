/**
 * POST /api/platforms/x/connect must start the OAuth flow only on the
 * callback's own host, because the flow cookie is host-only.
 */

import { beforeAll, beforeEach, describe, expect, jest, test } from '@jest/globals';
import '../setup';

jest.mock('../../app/api/_utils/auth', () => ({
  isAuthenticated: jest.fn(() => Promise.resolve(true)),
  getCurrentUserId: jest.fn(() => Promise.resolve('user-1')),
}));

jest.mock('../../lib/platforms/x/flow', () => ({
  sealXOAuthFlow: jest.fn(() => 'sealed-flow'),
}));

// The shared next/server mock returns a plain Response, which has no cookie
// jar, so give this route's responses one we can inspect.
const mockCookieSet = jest.fn();
jest.mock('next/server', () => ({
  NextResponse: {
    json: jest.fn((data: unknown, init?: ResponseInit) => {
      const response = new Response(JSON.stringify(data), {
        headers: { 'Content-Type': 'application/json' },
        status: init?.status ?? 200,
      });
      return Object.assign(response, { cookies: { set: mockCookieSet } });
    }),
  },
}));

const mockCreateAuthorizationRequest = jest.fn(() => ({
  authorizationUrl: 'https://x.com/i/oauth2/authorize?state=abc',
  state: 'a'.repeat(43),
  verifier: 'v'.repeat(43),
}));
jest.mock('../../lib/platforms/x/oauth', () => ({
  createAuthorizationRequest: mockCreateAuthorizationRequest,
  getXOAuthConfig: jest.fn(() => ({
    redirectUri: 'https://omnipost.example.com/api/platforms/x/callback',
  })),
  X_OAUTH_FLOW_COOKIE: 'omnipost-x-oauth-flow',
  X_OAUTH_FLOW_MAX_AGE_SECONDS: 600,
}));

type ConnectHandler = (request: Request) => Promise<Response>;
let POST: ConnectHandler;

function connectRequest(host: string): Request {
  return {
    method: 'POST',
    url: `https://${host}/api/platforms/x/connect`,
    headers: {
      get: (name: string) => {
        if (name === 'host') return host;
        if (name === 'x-forwarded-for') return '203.0.113.10';
        return null;
      },
    },
  } as unknown as Request;
}

describe('POST /api/platforms/x/connect', () => {
  beforeAll(async () => {
    const mod = await import('../../app/api/platforms/x/connect/route');
    POST = mod.POST as ConnectHandler;
  });

  beforeEach(() => {
    mockCreateAuthorizationRequest.mockClear();
    mockCookieSet.mockClear();
  });

  test('starts the flow on the callback host', async () => {
    const response = await POST(connectRequest('omnipost.example.com'));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { authorizationUrl: string | null };
    expect(body.authorizationUrl).toContain('https://x.com/');
    expect(mockCookieSet).toHaveBeenCalledWith(
      'omnipost-x-oauth-flow',
      'sealed-flow',
      expect.objectContaining({ httpOnly: true, path: '/api/platforms/x/callback' })
    );
    expect(mockCreateAuthorizationRequest).toHaveBeenCalledTimes(1);
  });

  test('sends a browser on another host to the callback host first', async () => {
    const response = await POST(connectRequest('omnipost-web.azurewebsites.net'));
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      authorizationUrl: string | null;
      restartUrl?: string;
    };
    expect(body.authorizationUrl).toBeNull();
    expect(body.restartUrl).toBe(
      'https://omnipost.example.com/settings/platforms?xConnection=moved'
    );
    expect(mockCookieSet).not.toHaveBeenCalled();
    expect(mockCreateAuthorizationRequest).not.toHaveBeenCalled();
  });
});
