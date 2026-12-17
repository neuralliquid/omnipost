import type { PrismaClient } from '@prisma/client';
import prisma from '@/lib/db/prisma';
import { decryptSecret, encryptSecret } from '@/lib/platforms/x/crypto';
import {
  LINKEDIN_PLATFORM_ID,
  type LinkedInIdentity,
  type LinkedInTokenResponse,
  revokeLinkedInToken,
} from './oauth';

const ACCESS_TOKEN_PURPOSE = 'linkedin-access-token';
/** Stop using a token shortly before LinkedIn expires it, so a queued post fails early and clearly. */
const EXPIRY_MARGIN_MS = 5 * 60 * 1000;

function getClient(): PrismaClient {
  if (!prisma) {
    throw new Error('Platform account persistence is not configured');
  }
  return prisma;
}

export interface LinkedInConnectionStatus {
  platform: typeof LINKEDIN_PLATFORM_ID;
  connected: boolean;
  status: 'connected' | 'expired' | 'revoked';
  username?: string;
  scopes: string[];
  expiresAt?: string;
  connectedAt?: string;
}

export interface LinkedInPublishingAccount {
  accessToken: string;
  memberId: string;
  /** Identifies the stored authorization the token came from. */
  accountId: string;
  accountUpdatedAt: Date;
}

/** The stored LinkedIn account changed while a new authorization was being saved. */
export class LinkedInAccountConflictError extends Error {
  constructor() {
    super('LinkedIn account changed while connecting; try connecting again');
    this.name = 'LinkedInAccountConflictError';
  }
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

function tokenExpiry(tokens: LinkedInTokenResponse): Date {
  return new Date(Date.now() + tokens.expires_in * 1000);
}

function isUsable(expiresAt: Date | null): boolean {
  return !expiresAt || expiresAt.getTime() > Date.now() + EXPIRY_MARGIN_MS;
}

function connectionRevision(account: { updatedAt: Date } | null): string | null {
  return account ? account.updatedAt.toISOString() : null;
}

/** The stored connection's revision, captured when Connect starts. */
export async function getLinkedInConnectionBaseline(userId: string): Promise<string | null> {
  const account = await getClient().platformAccount.findUnique({
    where: { userId_platform: { userId, platform: LINKEDIN_PLATFORM_ID } },
    select: { updatedAt: true },
  });
  return connectionRevision(account);
}

/**
 * Stores the member's LinkedIn authorization. LinkedIn issues member tokens for
 * about 60 days without a refresh token for most apps, so an expired account
 * is reconnected rather than refreshed.
 */
export async function saveLinkedInAccount(
  userId: string,
  identity: LinkedInIdentity,
  tokens: LinkedInTokenResponse,
  baseline: string | null
) {
  const client = getClient();
  const existing = await client.platformAccount.findUnique({
    where: { userId_platform: { userId, platform: LINKEDIN_PLATFORM_ID } },
  });
  // A Disconnect or another Connect since this flow started changes the revision.
  if (connectionRevision(existing) !== baseline) {
    throw new LinkedInAccountConflictError();
  }
  const data = {
    providerAccountId: identity.id,
    providerUsername: identity.name,
    encryptedAccessToken: encryptSecret(tokens.access_token, ACCESS_TOKEN_PURPOSE),
    encryptedRefreshToken: null,
    tokenType: (tokens.token_type ?? 'bearer').toLowerCase(),
    scopes: tokens.scope ?? '',
    expiresAt: tokenExpiry(tokens),
    status: 'connected',
    connectedAt: new Date(),
    refreshedAt: null,
    revokedAt: null,
  };

  // Write only if the row is unchanged since it was read, so a disconnect that lands
  // while this callback runs is not silently undone. The write and the read back share a
  // transaction, so a failed read leaves the earlier authorization in place.
  let account;
  if (existing) {
    account = await client.$transaction(async transaction => {
      const update = await transaction.platformAccount.updateMany({
        where: { id: existing.id, updatedAt: existing.updatedAt },
        data,
      });
      if (update.count !== 1) {
        throw new LinkedInAccountConflictError();
      }
      return transaction.platformAccount.findUniqueOrThrow({ where: { id: existing.id } });
    });
  } else {
    try {
      account = await client.platformAccount.create({
        data: { userId, platform: LINKEDIN_PLATFORM_ID, ...data },
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) throw new LinkedInAccountConflictError();
      throw error;
    }
  }

  if (existing?.status === 'connected' && existing.encryptedAccessToken) {
    try {
      await revokeLinkedInToken(decryptSecret(existing.encryptedAccessToken, ACCESS_TOKEN_PURPOSE));
    } catch (error) {
      console.warn('[LinkedIn] Could not revoke the replaced authorization', {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
    }
  }
  return account;
}

export async function getLinkedInConnectionStatus(
  userId: string
): Promise<LinkedInConnectionStatus> {
  const account = await getClient().platformAccount.findUnique({
    where: { userId_platform: { userId, platform: LINKEDIN_PLATFORM_ID } },
    select: {
      providerUsername: true,
      scopes: true,
      expiresAt: true,
      status: true,
      connectedAt: true,
    },
  });
  if (!account || account.status === 'revoked') {
    return { platform: LINKEDIN_PLATFORM_ID, connected: false, status: 'revoked', scopes: [] };
  }
  const connected = account.status === 'connected' && isUsable(account.expiresAt);
  return {
    platform: LINKEDIN_PLATFORM_ID,
    connected,
    status: connected ? 'connected' : 'expired',
    username: account.providerUsername || undefined,
    scopes: account.scopes.split(/[\s,]+/).filter(Boolean),
    expiresAt: account.expiresAt?.toISOString(),
    connectedAt: account.connectedAt.toISOString(),
  };
}

export async function getLinkedInPublishingAccount(
  userId: string
): Promise<LinkedInPublishingAccount> {
  const client = getClient();
  const account = await client.platformAccount.findUnique({
    where: { userId_platform: { userId, platform: LINKEDIN_PLATFORM_ID } },
  });
  if (!account || account.status !== 'connected') {
    throw new Error('LinkedIn account is not connected');
  }
  if (!isUsable(account.expiresAt)) {
    await client.platformAccount.updateMany({
      where: { id: account.id, status: 'connected', updatedAt: account.updatedAt },
      data: { status: 'expired' },
    });
    throw new Error('LinkedIn authorization has expired; reconnect LinkedIn in Settings');
  }
  return {
    accessToken: decryptSecret(account.encryptedAccessToken, ACCESS_TOKEN_PURPOSE),
    memberId: account.providerAccountId,
    accountId: account.id,
    accountUpdatedAt: account.updatedAt,
  };
}

/**
 * Marks the authorization that LinkedIn rejected as expired, so Settings offers
 * Reconnect. A newer connection saved since the token was read is left alone.
 */
export async function markLinkedInAuthorizationRejected(
  account: Pick<LinkedInPublishingAccount, 'accountId' | 'accountUpdatedAt'>
): Promise<boolean> {
  const update = await getClient().platformAccount.updateMany({
    where: { id: account.accountId, status: 'connected', updatedAt: account.accountUpdatedAt },
    data: { status: 'expired' },
  });
  return update.count === 1;
}

/** Removes the stored authorization. A failed revoke at LinkedIn does not keep the token here. */
export async function disconnectLinkedInAccount(userId: string): Promise<boolean> {
  const client = getClient();
  const account = await client.platformAccount.findUnique({
    where: { userId_platform: { userId, platform: LINKEDIN_PLATFORM_ID } },
  });
  if (!account || account.status === 'revoked') return false;

  const update = await client.platformAccount.updateMany({
    where: { id: account.id, updatedAt: account.updatedAt },
    data: {
      encryptedAccessToken: '',
      encryptedRefreshToken: null,
      status: 'revoked',
      revokedAt: new Date(),
    },
  });
  if (update.count !== 1) return false;

  if (account.encryptedAccessToken && isUsable(account.expiresAt)) {
    try {
      await revokeLinkedInToken(decryptSecret(account.encryptedAccessToken, ACCESS_TOKEN_PURPOSE));
    } catch (error) {
      console.warn('[LinkedIn] Could not revoke the authorization at LinkedIn', {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
    }
  }
  return true;
}
