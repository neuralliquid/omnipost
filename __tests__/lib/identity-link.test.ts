/** @jest-environment node */

import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { Prisma, type PrismaClient } from '@prisma/client';
import {
  ExternalIdentityMismatchError,
  ExternalIdentityUnknownError,
  linkExternalUser,
  resolveExternalUser,
} from '../../lib/auth/external-user';
import { openIdentityLink, sealIdentityLink } from '../../lib/auth/identity-link';
import { encryptSecret } from '../../lib/platforms/x/crypto';

const originalEnvironment = { ...process.env };
const user = (id: string) => ({ id, username: id, role: 'user' });
const identity = { provider: 'mystira', externalId: 'subject-1' };

const mockFindUnique = jest.fn<(args: unknown) => Promise<unknown>>();
const mockFindFirst = jest.fn<(args: unknown) => Promise<unknown>>();
const mockCreate = jest.fn<(args: unknown) => Promise<unknown>>();
const client = {
  externalIdentity: { findUnique: mockFindUnique, findFirst: mockFindFirst, create: mockCreate },
} as unknown as PrismaClient;

describe('adding a Mystira sign-in to the account in use', () => {
  beforeEach(() => {
    process.env.PLATFORM_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
    for (const mock of [mockFindUnique, mockFindFirst, mockCreate]) mock.mockReset();
    mockFindUnique.mockResolvedValue(null);
    mockFindFirst.mockResolvedValue(null);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    process.env = { ...originalEnvironment };
  });

  test('a sealed link opens until it expires', () => {
    const sealed = sealIdentityLink('user-1', {
      mismatchPath: '/settings/platforms',
      cancelledPath: '/settings',
    });
    expect(openIdentityLink(sealed)).toMatchObject({ userId: 'user-1' });

    const later = Date.now() + 11 * 60_000;
    jest.spyOn(Date, 'now').mockReturnValue(later);
    expect(openIdentityLink(sealed)).toBeNull();
  });

  test('a link that OmniPost did not seal for this is refused', () => {
    const payload = JSON.stringify({
      userId: 'user-1',
      mismatchPath: '/',
      cancelledPath: '/',
      expiresAt: Date.now() + 60_000,
    });
    expect(openIdentityLink(payload)).toBeNull();
    expect(openIdentityLink(encryptSecret(payload, 'another-purpose'))).toBeNull();
  });

  test('an unused sign-in is added to the account', async () => {
    mockCreate.mockResolvedValue({ user: user('user-1') });
    await expect(linkExternalUser(client, 'user-1', identity)).resolves.toEqual({
      ...user('user-1'),
      isNew: false,
    });
    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({ data: { ...identity, userId: 'user-1' } })
    );
  });

  test('a sign-in already on the account is accepted without another row', async () => {
    mockFindUnique.mockResolvedValue({ user: user('user-1') });
    await expect(linkExternalUser(client, 'user-1', identity)).resolves.toMatchObject({
      id: 'user-1',
    });
    expect(mockCreate).not.toHaveBeenCalled();
  });

  test('a different sign-in linked at the same moment wins', async () => {
    mockCreate.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('taken', { code: 'P2002', clientVersion: 'test' })
    );
    await expect(linkExternalUser(client, 'user-1', identity)).rejects.toThrow(
      ExternalIdentityMismatchError
    );
  });

  test("someone else's sign-in, or a second one, is refused", async () => {
    mockFindUnique.mockResolvedValueOnce({ user: user('user-2') });
    await expect(linkExternalUser(client, 'user-1', identity)).rejects.toThrow(
      ExternalIdentityMismatchError
    );

    mockFindFirst.mockResolvedValueOnce({ id: 'other-identity' });
    await expect(linkExternalUser(client, 'user-1', identity)).rejects.toThrow(
      ExternalIdentityMismatchError
    );
    expect(mockCreate).not.toHaveBeenCalled();
  });

  test('a provider that may not open accounts signs in only people it is linked to', async () => {
    const input = { ...identity, provider: 'celladore', email: 'a@example.test', name: 'A' };
    await expect(resolveExternalUser(client, input, { mayCreate: false })).rejects.toBeInstanceOf(
      ExternalIdentityUnknownError
    );
    expect(mockCreate).not.toHaveBeenCalled();

    mockFindUnique.mockResolvedValue({ user: user('user-1') });
    await expect(resolveExternalUser(client, input, { mayCreate: false })).resolves.toMatchObject({
      id: 'user-1',
      isNew: false,
    });
  });
});
