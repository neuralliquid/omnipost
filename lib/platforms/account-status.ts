import type { PrismaClient } from '@prisma/client';
import prisma from '@/lib/db/prisma';

/** Stop using an access token shortly before the platform expires it. */
export const ACCESS_TOKEN_EXPIRY_MARGIN_MS = 5 * 60 * 1000;

export interface StoredPlatformConnection {
  platform: string;
  connected: boolean;
  status: 'connected' | 'expired' | 'revoked';
  username?: string;
  scopes: string[];
  expiresAt?: string;
  connectedAt?: string;
}

function getClient(): PrismaClient {
  if (!prisma) {
    throw new Error('Platform account persistence is not configured');
  }
  return prisma;
}

export function isAccessTokenUsable(expiresAt: Date | null): boolean {
  return !expiresAt || expiresAt.getTime() > Date.now() + ACCESS_TOKEN_EXPIRY_MARGIN_MS;
}

/**
 * Reads a stored platform authorization without decrypting it. An account whose
 * access token has expired still counts as connected when it holds a refresh token,
 * because the publisher refreshes it before posting.
 */
export async function getStoredPlatformConnection(
  userId: string,
  platform: string
): Promise<StoredPlatformConnection> {
  const account = await getClient().platformAccount.findUnique({
    where: { userId_platform: { userId, platform } },
    select: {
      providerUsername: true,
      scopes: true,
      expiresAt: true,
      status: true,
      connectedAt: true,
      encryptedRefreshToken: true,
    },
  });
  if (!account || account.status === 'revoked') {
    return { platform, connected: false, status: 'revoked', scopes: [] };
  }
  // A refresh in progress is a normal state: the publisher waits for its result.
  const connected =
    (account.status === 'connected' || account.status === 'refreshing') &&
    (isAccessTokenUsable(account.expiresAt) || Boolean(account.encryptedRefreshToken));
  return {
    platform,
    connected,
    status: connected ? 'connected' : 'expired',
    username: account.providerUsername || undefined,
    scopes: account.scopes.split(/[\s,]+/).filter(Boolean),
    expiresAt: account.expiresAt?.toISOString(),
    connectedAt: account.connectedAt.toISOString(),
  };
}

/**
 * The provider's id for the connected account, such as a LinkedIn member id, or
 * null when nothing is connected. Scheduled jobs keep it so a later reconnect to
 * a different account cannot redirect them.
 */
export async function getConnectedProviderAccountId(
  userId: string,
  platform: string
): Promise<string | null> {
  const account = await getClient().platformAccount.findUnique({
    where: { userId_platform: { userId, platform } },
    select: { providerAccountId: true, status: true },
  });
  if (!account || account.status === 'revoked' || !account.providerAccountId) return null;
  return account.providerAccountId;
}
