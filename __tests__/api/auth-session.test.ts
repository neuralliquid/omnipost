import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import '../setup';

const mockGetCurrentUser = jest.fn<() => Promise<Record<string, string> | null>>();
const mockFindUnique = jest.fn<(query: unknown) => Promise<{ email: string } | null>>();
const mockSignOutUrl = jest.fn<(origin: string) => Promise<string | null>>();

jest.mock('../../lib/auth/auth-service', () => ({
  authService: { getCurrentUser: () => mockGetCurrentUser() },
}));
jest.mock('../../lib/db/prisma', () => ({
  prisma: { user: { findUnique: (query: unknown) => mockFindUnique(query) } },
}));
jest.mock('../../lib/auth/identity-provider', () => ({
  getProviderSignOutUrl: (origin: string) => mockSignOutUrl(origin),
  isPlaceholderEmail: (email: string) => email.endsWith('@identity.mystira.app'),
}));
jest.mock('../../app/api/_utils/audit', () => ({
  createLogEntry: jest.fn(() => ({})),
  logToAuditTrail: jest.fn(),
}));
const mockCookieSet = jest.fn();
jest.mock('next/headers', () => ({
  cookies: jest.fn(async () => ({ set: mockCookieSet, get: jest.fn() })),
  headers: jest.fn(async () => ({ get: jest.fn(() => null) })),
}));

type Handler = (request: Request) => Promise<Response>;
const { GET } = require('../../app/api/auth/session/route') as { GET: Handler };
const { DELETE } = require('../../app/api/auth/route') as { DELETE: Handler };

function requestTo(path: string): Request {
  return {
    url: `http://internal:3000${path}`,
    method: 'GET',
    headers: new Headers({
      'x-forwarded-host': 'omnipost.example.test',
      'x-forwarded-proto': 'https',
    }),
  } as unknown as Request;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  mockGetCurrentUser.mockResolvedValue({ id: 'u1', username: 'sam-0123456789', role: 'user' });
});

describe('GET /api/auth/session', () => {
  async function sessionUser() {
    const response = await GET(requestTo('/api/auth/session'));
    return ((await response.json()) as { user: { username: string; email: string | null } }).user;
  }

  test('says which email the account uses', async () => {
    mockFindUnique.mockResolvedValue({ email: 'sam@example.test' });
    expect(await sessionUser()).toMatchObject({
      username: 'sam-0123456789',
      email: 'sam@example.test',
    });
  });

  test('hides a stand-in email', async () => {
    mockFindUnique.mockResolvedValue({ email: '0123456789abcdef@identity.mystira.app' });
    expect((await sessionUser()).email).toBeNull();
  });

  test('keeps the session when the email cannot be read', async () => {
    mockFindUnique.mockRejectedValue(new Error('database down'));
    expect(await sessionUser()).toMatchObject({ username: 'sam-0123456789', email: null });
  });
});

describe('DELETE /api/auth', () => {
  test('clears the cookie and says where to end the provider session', async () => {
    mockSignOutUrl.mockResolvedValue('https://identity.example.test/connect/endsession');
    const response = await DELETE(requestTo('/api/auth'));

    expect(await response.json()).toEqual({
      message: 'Logged out successfully',
      signOutUrl: 'https://identity.example.test/connect/endsession',
    });
    expect(mockSignOutUrl).toHaveBeenCalledWith('https://omnipost.example.test');
    expect(mockCookieSet).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'auth-token', value: '', maxAge: 0 })
    );
  });

  test('still signs out when the provider address cannot be built', async () => {
    mockSignOutUrl.mockRejectedValue(new Error('provider down'));
    const response = await DELETE(requestTo('/api/auth'));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ message: 'Logged out successfully' });
  });
});
