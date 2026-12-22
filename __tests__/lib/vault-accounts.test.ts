import { beforeAll, beforeEach, describe, expect, jest, test } from '@jest/globals';

type Row = {
  id: string;
  userId: string;
  platform: string;
  status: string;
  encryptedAccessToken: string;
  vaultConnectionId: string | null;
  updatedAt: Date;
};
type Write = { where: Record<string, unknown>; data: Record<string, unknown> };

const mockFindMany = jest.fn<(args: unknown) => Promise<Row[]>>();
const mockUpdateMany = jest.fn<(args: Write) => Promise<{ count: number }>>();
const mockCreate = jest.fn<(args: { data: Record<string, unknown> }) => Promise<unknown>>();
const mockDelete = jest.fn<(userId: string, connectionId: string) => Promise<void>>();

const row = (overrides: Partial<Row> = {}): Row => ({
  id: 'row-1',
  userId: 'user-1',
  platform: 'linkedin',
  status: 'connected',
  encryptedAccessToken: '',
  vaultConnectionId: 'old',
  updatedAt: new Date('2026-12-01T00:00:00Z'),
  ...overrides,
});
const connection = {
  id: 'new',
  provider: 'linkedin' as const,
  displayName: 'Sam',
  scopes: ['w_member_social'],
  targets: [],
};

let accounts: typeof import('../../lib/vault/accounts');

describe('stored vault accounts', () => {
  beforeAll(async () => {
    const platformAccount = {
      findMany: mockFindMany,
      updateMany: mockUpdateMany,
      create: mockCreate,
    };
    jest.doMock('@/lib/db/prisma', () => ({
      __esModule: true,
      default: {
        platformAccount,
        $transaction: (run: (transaction: unknown) => Promise<unknown>) => run({ platformAccount }),
      },
    }));
    jest.doMock('../../lib/vault/client', () => ({ deleteVaultConnection: mockDelete }));
    jest.doMock('../../lib/vault/config', () => ({ getVaultConfig: () => ({}) }));
    jest.doMock('../../lib/vault/fetch', () => ({ createVaultFetch: jest.fn() }));
    accounts = await import('../../lib/vault/accounts');
  });

  beforeEach(() => {
    for (const mock of [mockFindMany, mockUpdateMany, mockCreate, mockDelete]) mock.mockReset();
    mockUpdateMany.mockResolvedValue({ count: 1 });
    mockDelete.mockResolvedValue(undefined);
  });

  async function save(baseline: string) {
    return accounts.saveVaultAccounts(
      'user-1',
      connection as unknown as Parameters<typeof accounts.saveVaultAccounts>[1],
      baseline
    );
  }

  test('a reconnect writes only over the row it read, then ends the replaced connection', async () => {
    const stored = row();
    mockFindMany.mockResolvedValue([stored]);
    const baseline = await accounts.getVaultConnectionBaseline('user-1', 'linkedin');

    await expect(save(baseline)).resolves.toBe('connected');

    const [write] = mockUpdateMany.mock.calls[0];
    expect(write.where).toEqual({ id: 'row-1', updatedAt: stored.updatedAt });
    expect(write.data).toMatchObject({ status: 'connected', vaultConnectionId: 'new' });
    expect(mockDelete).toHaveBeenCalledWith('user-1', 'old');
  });

  test('a first connect creates the row', async () => {
    mockFindMany.mockResolvedValue([]);
    await expect(save('')).resolves.toBe('connected');
    expect(mockCreate.mock.calls[0][0].data).toMatchObject({
      userId: 'user-1',
      platform: 'linkedin',
      providerAccountId: 'vault:new',
    });
  });

  test('a callback that started before a disconnect changes nothing', async () => {
    mockFindMany.mockResolvedValueOnce([row()]);
    const baseline = await accounts.getVaultConnectionBaseline('user-1', 'linkedin');
    mockFindMany.mockResolvedValueOnce([
      row({ status: 'revoked', updatedAt: new Date('2026-12-02T00:00:00Z') }),
    ]);

    await expect(save(baseline)).rejects.toThrow(accounts.VaultAccountConflictError);

    expect(mockUpdateMany).not.toHaveBeenCalled();
    expect(mockDelete).not.toHaveBeenCalled();
  });

  test('a change between the read and the write is a conflict', async () => {
    mockFindMany.mockResolvedValue([row()]);
    const baseline = await accounts.getVaultConnectionBaseline('user-1', 'linkedin');
    mockUpdateMany.mockResolvedValueOnce({ count: 0 });
    await expect(save(baseline)).rejects.toThrow(accounts.VaultAccountConflictError);
  });

  test('a disconnect clears only rows that use the connection it ended', async () => {
    mockFindMany.mockResolvedValue([row()]);
    await expect(accounts.disconnectVaultAccounts('user-1', 'linkedin')).resolves.toBe(true);
    expect(mockDelete).toHaveBeenCalledWith('user-1', 'old');
    expect(mockUpdateMany.mock.calls[0][0].where).toEqual({
      userId: 'user-1',
      vaultConnectionId: 'old',
    });
  });
});
