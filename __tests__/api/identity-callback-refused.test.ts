/** @jest-environment node */

import { beforeEach, expect, jest, test } from '@jest/globals';

const mockStored = new Map<string, string>();
const mockInitiate = jest.fn();
const mockOpenLink = jest.fn();

jest.mock('next/server', () => ({
  NextResponse: {
    json: (_body: unknown, init?: { status?: number }) => ({ status: init?.status ?? 200 }),
    redirect: (url: URL) => ({ status: 307, location: url.toString() }),
  },
}));
jest.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (mockStored.has(name) ? { value: mockStored.get(name) } : undefined),
    set: jest.fn(),
    delete: (name: string) => mockStored.delete(name),
  }),
}));
jest.mock('../../app/api/_utils/rateLimit', () => ({
  withRateLimit: (handler: unknown) => handler,
  RateLimitPresets: {},
}));
jest.mock('../../app/api/_utils/audit', () => ({
  createLogEntry: jest.fn(),
  logToAuditTrail: jest.fn(),
}));
jest.mock('../../app/api/_utils/auth', () => ({ getVerifiedCurrentUserId: async () => null }));
jest.mock('../../lib/auth/auth-service', () => ({ authService: {} }));
jest.mock('../../lib/db/prisma', () => ({ prisma: null }));
jest.mock('../../lib/analytics/repository', () => ({ recordAnalyticsEvents: jest.fn() }));
jest.mock('../../lib/vault/person-session', () => ({ savePersonSession: jest.fn() }));
jest.mock('../../lib/auth/public-origin', () => ({
  getPublicOrigin: () => 'https://omnipost.example.test',
}));
jest.mock('../../lib/auth/identity-link', () => ({
  openIdentityLink: (value: string) => mockOpenLink(value),
}));
jest.mock('../../lib/auth/identity-provider', () => ({
  handleAuthCallback: jest.fn(),
  initiateExternalAuth: () => mockInitiate(),
}));

// Loaded after the mocks above, which a static import would run ahead of.
const { GET } = require('../../app/api/auth/callback/[provider]/route') as {
  GET: (request: Request) => Promise<unknown>;
};

const COOKIE = 'oauth-state-celladore';

function store(extra: Record<string, unknown> = {}) {
  mockStored.set(
    COOKIE,
    JSON.stringify({
      state: 's1',
      redirect: '/settings?identity=linked',
      codeVerifier: 'v',
      ...extra,
    })
  );
}

const refuse = async (state: string) =>
  (await GET(
    new Request(
      `https://omnipost.example.test/api/auth/callback/celladore?error=access_denied&state=${state}`
    )
  )) as { status: number; location?: string };

beforeEach(() => {
  mockStored.clear();
  jest.clearAllMocks();
});

test('a cancelled link goes back to Settings without starting another sign-in', async () => {
  store({ link: 'sealed' });
  mockOpenLink.mockReturnValue({
    userId: 'user-1',
    mismatchPath: '/settings?identity=mismatch',
    cancelledPath: '/settings',
  });
  const response = await refuse('s1');
  expect(response.location).toBe('https://omnipost.example.test/settings');
  expect(mockInitiate).not.toHaveBeenCalled();
  expect(mockStored.has(COOKIE)).toBe(false);
});

test('a cancelled platform connection reports its outcome, so onboarding can go on', async () => {
  store({ link: 'sealed' });
  mockOpenLink.mockReturnValue({
    userId: 'user-1',
    mismatchPath: '/settings/platforms?linkedinConnection=identity_mismatch',
    cancelledPath: '/settings/platforms?linkedinConnection=denied',
  });
  const response = await refuse('s1');
  expect(response.location).toBe(
    'https://omnipost.example.test/settings/platforms?linkedinConnection=denied'
  );
});

test('a cancelled sign-in goes back to the login page and says so', async () => {
  store();
  const response = await refuse('s1');
  expect(response.location).toBe('https://omnipost.example.test/login?notice=cancelled');
  expect(mockInitiate).not.toHaveBeenCalled();
});

test('an error for another sign-in leaves the one in progress alone', async () => {
  store();
  expect((await refuse('s2')).status).toBe(400);
  expect(mockStored.has(COOKIE)).toBe(true);
});
