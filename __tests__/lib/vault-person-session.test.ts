import { afterEach, beforeAll, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { decryptSecret, encryptSecret } from '../../lib/platforms/x/crypto';
import { IdentityRefreshError } from '../../lib/auth/identity-provider';

const mockFindUnique = jest.fn<(args: unknown) => Promise<unknown>>();
const mockFindMany = jest.fn<(args: unknown) => Promise<unknown>>();
const mockUpdateMany = jest.fn<
  (args: { where: Record<string, unknown>; data: Record<string, unknown> }) => Promise<{
    count: number;
  }>
>();
const mockRefresh = jest.fn<(token: string) => Promise<unknown>>();

const originalEnvironment = { ...process.env };
let sessions: typeof import('../../lib/vault/person-session');

function session(overrides: Record<string, unknown> = {}) {
  return {
    userId: 'user-1',
    provider: 'mystira',
    encryptedRefreshToken: encryptSecret('refresh-1', 'identity-refresh-token'),
    encryptedAccessToken: encryptSecret('access-1', 'identity-access-token'),
    accessExpiresAt: new Date(Date.now() + 10 * 60_000),
    status: 'active',
    updatedAt: new Date(),
    ...overrides,
  };
}

describe('the kept Identity sign-in', () => {
  beforeAll(async () => {
    process.env.PLATFORM_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
    jest.doMock('@/lib/db/prisma', () => ({
      __esModule: true,
      default: {
        identitySession: {
          findUnique: mockFindUnique,
          findMany: mockFindMany,
          updateMany: mockUpdateMany,
        },
      },
    }));
    jest.doMock('@/lib/auth/identity-provider', () => ({
      IdentityRefreshError,
      refreshIdentityTokens: mockRefresh,
    }));
    sessions = await import('../../lib/vault/person-session');
  });

  beforeEach(() => {
    process.env.PLATFORM_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
    for (const mock of [mockFindUnique, mockFindMany, mockUpdateMany, mockRefresh]) {
      mock.mockReset();
    }
    mockUpdateMany.mockResolvedValue({ count: 1 });
  });

  afterEach(() => {
    process.env = { ...originalEnvironment };
  });

  test('a token with time left is used without renewing', async () => {
    mockFindUnique.mockResolvedValueOnce(session());
    await expect(sessions.getPersonToken('user-1')).resolves.toBe('access-1');
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  test('an expiring token is claimed, renewed and stored encrypted', async () => {
    const row = session({ accessExpiresAt: new Date(Date.now() + 1_000) });
    mockFindUnique.mockResolvedValueOnce(row);
    mockRefresh.mockResolvedValueOnce({
      accessToken: 'access-2',
      refreshToken: 'refresh-2',
      expiresIn: 900,
    });

    await expect(sessions.getPersonToken('user-1')).resolves.toBe('access-2');

    expect(mockRefresh).toHaveBeenCalledWith('refresh-1');
    const [claim, save] = mockUpdateMany.mock.calls.map(([args]) => args);
    expect(claim).toMatchObject({
      where: { status: 'active', updatedAt: row.updatedAt },
      data: { status: 'renewing' },
    });
    expect(save.where).toMatchObject({ encryptedRefreshToken: row.encryptedRefreshToken });
    expect(decryptSecret(String(save.data.encryptedRefreshToken), 'identity-refresh-token')).toBe(
      'refresh-2'
    );
  });

  test('a second worker waits for the first instead of spending the same refresh token', async () => {
    mockFindUnique
      .mockResolvedValueOnce(session({ status: 'renewing' }))
      .mockResolvedValueOnce(session());
    await expect(sessions.getPersonToken('user-1')).resolves.toBe('access-1');
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  test('new tokens are saved again after a database hiccup, without using the old one twice', async () => {
    mockFindUnique.mockResolvedValueOnce(session({ accessExpiresAt: new Date(0) }));
    mockRefresh.mockResolvedValueOnce({
      accessToken: 'access-2',
      refreshToken: 'refresh-2',
      expiresIn: 900,
    });
    mockUpdateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockRejectedValueOnce(new Error('connection reset'));
    await expect(sessions.getPersonToken('user-1')).resolves.toBe('access-2');
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(mockUpdateMany).toHaveBeenCalledTimes(3);
  });

  test('a sign-in that Identity ended asks the person to sign in again', async () => {
    mockFindUnique.mockResolvedValueOnce(session({ accessExpiresAt: new Date(0) }));
    mockRefresh.mockRejectedValueOnce(new IdentityRefreshError(true));
    await expect(sessions.getPersonToken('user-1')).rejects.toBeInstanceOf(
      sessions.PersonSignInRequiredError
    );
    expect(mockUpdateMany.mock.calls[1][0].data).toEqual({ status: 'signed_out' });
  });

  test('an Identity outage leaves the sign-in usable', async () => {
    mockFindUnique.mockResolvedValueOnce(session({ accessExpiresAt: new Date(0) }));
    mockRefresh.mockRejectedValueOnce(new IdentityRefreshError(false));
    await expect(sessions.getPersonToken('user-1')).rejects.toBeInstanceOf(IdentityRefreshError);
    expect(mockUpdateMany.mock.calls[1][0].data).toEqual({ status: 'active' });
  });

  test('a sign-in from another provider is not used, and its token is not sent on', async () => {
    process.env.PHOENIX_VAULT_IDENTITY_PROVIDER = 'celladore';
    mockFindUnique.mockResolvedValue(session({ accessExpiresAt: new Date(0) }));
    await expect(sessions.getPersonToken('user-1')).rejects.toBeInstanceOf(
      sessions.PersonSignInRequiredError
    );
    await expect(sessions.hasPersonSession('user-1')).resolves.toBe(false);
    expect(mockRefresh).not.toHaveBeenCalled();
    expect(mockUpdateMany).not.toHaveBeenCalled();
  });

  test('idle sign-ins are renewed even while their token still works', async () => {
    mockFindMany.mockResolvedValueOnce([{ userId: 'user-1' }]);
    mockFindUnique.mockResolvedValueOnce(session());
    mockRefresh.mockResolvedValueOnce({
      accessToken: 'access-2',
      refreshToken: 'refresh-2',
      expiresIn: 900,
    });
    await expect(sessions.keepPersonSessionsAlive()).resolves.toBe(1);
  });
});
