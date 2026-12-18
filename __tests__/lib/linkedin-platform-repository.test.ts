import { afterEach, beforeAll, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { encryptSecret } from '../../lib/platforms/x/crypto';

const mockFindUnique = jest.fn<(args: unknown) => Promise<unknown>>();
const mockCreate = jest.fn<(args: unknown) => Promise<unknown>>();
const mockUpdateMany = jest.fn<(args: unknown) => Promise<{ count: number }>>();
const mockFindUniqueOrThrow = jest.fn<(args: unknown) => Promise<unknown>>();
const mockRevokeLinkedInToken = jest.fn<(token: string) => Promise<void>>();

/** Rows written inside the current transaction; dropped if the callback throws. */
let committed: Array<{ args: unknown }> = [];

const transactionClient = {
  platformAccount: {
    updateMany: mockUpdateMany,
    findUniqueOrThrow: mockFindUniqueOrThrow,
  },
};

const mockTransaction = jest.fn(
  async <T>(callback: (tx: typeof transactionClient) => Promise<T>): Promise<T> => {
    const pending: Array<{ args: unknown }> = [];
    mockUpdateMany.mockImplementation(async args => {
      pending.push({ args });
      return { count: 1 };
    });
    const result = await callback(transactionClient);
    committed = committed.concat(pending);
    return result;
  }
);

const originalEnvironment = { ...process.env };
let repository: typeof import('../../lib/platforms/linkedin/repository');

const identity = { id: 'member-1', name: 'Test Member' };
const tokens = {
  access_token: 'new-access-token',
  expires_in: 5_184_000,
  scope: 'openid profile w_member_social',
  token_type: 'Bearer',
};

describe('LinkedIn platform account repository', () => {
  beforeAll(async () => {
    jest.doMock('@/lib/db/prisma', () => ({
      __esModule: true,
      default: {
        $transaction: mockTransaction,
        platformAccount: {
          findUnique: mockFindUnique,
          create: mockCreate,
          updateMany: mockUpdateMany,
          findUniqueOrThrow: mockFindUniqueOrThrow,
        },
      },
    }));
    jest.doMock('../../lib/platforms/linkedin/oauth', () => {
      const actual = jest.requireActual('../../lib/platforms/linkedin/oauth') as Record<
        string,
        unknown
      >;
      return { ...actual, revokeLinkedInToken: mockRevokeLinkedInToken };
    });
    repository = await import('../../lib/platforms/linkedin/repository');
  });

  beforeEach(() => {
    process.env.PLATFORM_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
    committed = [];
    for (const mock of [
      mockFindUnique,
      mockCreate,
      mockUpdateMany,
      mockFindUniqueOrThrow,
      mockRevokeLinkedInToken,
      mockTransaction,
    ]) {
      mock.mockClear();
    }
    mockFindUniqueOrThrow.mockReset();
    mockRevokeLinkedInToken.mockReset();
  });

  afterEach(() => {
    process.env = { ...originalEnvironment };
  });

  const BASELINE = '2026-01-01T00:00:00.000Z';

  function existingAccount() {
    return {
      id: 'account-1',
      status: 'connected',
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      encryptedAccessToken: encryptSecret('old-access-token', 'linkedin-access-token'),
    };
  }

  test('replaces an existing authorization and reads it back in one transaction', async () => {
    mockFindUnique.mockResolvedValueOnce(existingAccount());
    mockFindUniqueOrThrow.mockResolvedValueOnce({ id: 'account-1', status: 'connected' });
    mockRevokeLinkedInToken.mockResolvedValueOnce();

    const account = await repository.saveLinkedInAccount('user-1', identity, tokens, BASELINE);

    expect(account).toEqual({ id: 'account-1', status: 'connected' });
    expect(mockTransaction).toHaveBeenCalledTimes(1);
    expect(committed).toHaveLength(1);
    expect(committed[0].args).toMatchObject({
      where: { id: 'account-1', updatedAt: new Date('2026-01-01T00:00:00.000Z') },
    });
    expect(mockRevokeLinkedInToken).toHaveBeenCalledWith('old-access-token');
  });

  test('rolls the write back and keeps the old token when the read back fails', async () => {
    mockFindUnique.mockResolvedValueOnce(existingAccount());
    mockFindUniqueOrThrow.mockRejectedValueOnce(new Error('read failed'));

    await expect(
      repository.saveLinkedInAccount('user-1', identity, tokens, BASELINE)
    ).rejects.toThrow('read failed');

    expect(committed).toHaveLength(0);
    expect(mockRevokeLinkedInToken).not.toHaveBeenCalled();
  });

  test('reports a conflict when the account changed since it was read', async () => {
    mockFindUnique.mockResolvedValueOnce(existingAccount());
    mockTransaction.mockImplementationOnce(async callback => {
      mockUpdateMany.mockResolvedValueOnce({ count: 0 });
      return callback(transactionClient);
    });

    await expect(
      repository.saveLinkedInAccount('user-1', identity, tokens, BASELINE)
    ).rejects.toBeInstanceOf(repository.LinkedInAccountConflictError);
    expect(mockFindUniqueOrThrow).not.toHaveBeenCalled();
    expect(mockRevokeLinkedInToken).not.toHaveBeenCalled();
  });

  test('does not undo a Disconnect made after Connect started', async () => {
    // Disconnect in another tab moved the row to a newer revision.
    mockFindUnique.mockResolvedValueOnce({
      ...existingAccount(),
      status: 'revoked',
      encryptedAccessToken: '',
      updatedAt: new Date('2026-01-01T00:05:00.000Z'),
    });

    await expect(
      repository.saveLinkedInAccount('user-1', identity, tokens, BASELINE)
    ).rejects.toBeInstanceOf(repository.LinkedInAccountConflictError);
    expect(mockTransaction).not.toHaveBeenCalled();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  test('does not save when an account appeared after a Connect that found none', async () => {
    mockFindUnique.mockResolvedValueOnce(existingAccount());

    await expect(
      repository.saveLinkedInAccount('user-1', identity, tokens, null)
    ).rejects.toBeInstanceOf(repository.LinkedInAccountConflictError);
    expect(mockTransaction).not.toHaveBeenCalled();
  });
});
