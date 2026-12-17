import type { PrismaClient } from '@prisma/client';
import prisma from '@/lib/db/prisma';
import { isAccessTokenUsable } from '@/lib/platforms/account-status';
import { decryptSecret, encryptSecret } from '@/lib/platforms/x/crypto';
import {
  isDefinitiveTikTokAuthorizationError,
  refreshTikTokAccessToken,
  revokeTikTokToken,
  TIKTOK_PLATFORM_ID,
  type TikTokIdentity,
  type TikTokTokenResponse,
} from './oauth';

const ACCESS_TOKEN_PURPOSE = 'tiktok-access-token';
const REFRESH_TOKEN_PURPOSE = 'tiktok-refresh-token';
/** A refresh claim older than this is treated as abandoned (the worker that held it died). */
const REFRESH_CLAIM_TTL_MS = 2 * 60 * 1000;
const REFRESH_CONTENDER_ATTEMPTS = 80;
const REFRESH_CONTENDER_DELAY_MS = 250;

function getClient(): PrismaClient {
  if (!prisma) {
    throw new Error('Platform account persistence is not configured');
  }
  return prisma;
}

function tokenExpiry(tokens: TikTokTokenResponse): Date {
  return new Date(Date.now() + tokens.expires_in * 1000);
}

function claimIsStale(updatedAt: Date): boolean {
  return updatedAt.getTime() <= Date.now() - REFRESH_CLAIM_TTL_MS;
}

function wait(milliseconds: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown error';
}

/**
 * Stores the creator's TikTok authorization. TikTok access tokens last about a
 * day and refresh tokens about a year, so both are kept, encrypted.
 */
export async function saveTikTokAccount(
  userId: string,
  identity: TikTokIdentity,
  tokens: TikTokTokenResponse
) {
  const client = getClient();
  const existing = await client.platformAccount.findUnique({
    where: { userId_platform: { userId, platform: TIKTOK_PLATFORM_ID } },
  });
  const data = {
    providerAccountId: identity.id,
    providerUsername: identity.name,
    encryptedAccessToken: encryptSecret(tokens.access_token, ACCESS_TOKEN_PURPOSE),
    encryptedRefreshToken: encryptSecret(tokens.refresh_token, REFRESH_TOKEN_PURPOSE),
    tokenType: (tokens.token_type ?? 'bearer').toLowerCase(),
    scopes: tokens.scope ?? '',
    expiresAt: tokenExpiry(tokens),
    status: 'connected',
    connectedAt: new Date(),
    refreshedAt: null,
    revokedAt: null,
  };

  const account = await client.platformAccount.upsert({
    where: { userId_platform: { userId, platform: TIKTOK_PLATFORM_ID } },
    create: { userId, platform: TIKTOK_PLATFORM_ID, ...data },
    update: data,
  });

  // Revoking ends the creator's whole authorization of this app, so only revoke
  // the replaced one when it belongs to a different TikTok account.
  if (
    existing &&
    existing.status !== 'revoked' &&
    existing.encryptedAccessToken &&
    existing.providerAccountId !== identity.id &&
    isAccessTokenUsable(existing.expiresAt)
  ) {
    try {
      await revokeTikTokToken(decryptSecret(existing.encryptedAccessToken, ACCESS_TOKEN_PURPOSE));
    } catch (error) {
      console.warn('[TikTok] Could not revoke the replaced authorization', {
        error: errorMessage(error),
      });
    }
  }
  return account;
}

async function waitForWinningRefresh(client: PrismaClient, userId: string): Promise<string> {
  for (let attempt = 0; attempt < REFRESH_CONTENDER_ATTEMPTS; attempt += 1) {
    await wait(REFRESH_CONTENDER_DELAY_MS);
    const account = await client.platformAccount.findUnique({
      where: { userId_platform: { userId, platform: TIKTOK_PLATFORM_ID } },
    });
    if (!account) throw new Error('TikTok account is not connected');
    if (account.status === 'connected') {
      if (isAccessTokenUsable(account.expiresAt)) {
        return decryptSecret(account.encryptedAccessToken, ACCESS_TOKEN_PURPOSE);
      }
      return getValidTikTokAccessToken(userId);
    }
    if (account.status !== 'refreshing') {
      throw new Error('TikTok authorization has expired; reconnect TikTok in Settings');
    }
    if (claimIsStale(account.updatedAt)) return getValidTikTokAccessToken(userId);
  }
  throw new Error('TikTok authorization refresh is still in progress');
}

/**
 * Returns an access token that is good for at least five more minutes,
 * refreshing it first when needed. Only one worker refreshes at a time: it
 * claims the row by moving it to `refreshing`, and the others wait for it.
 */
export async function getValidTikTokAccessToken(userId: string): Promise<string> {
  const client = getClient();
  const account = await client.platformAccount.findUnique({
    where: { userId_platform: { userId, platform: TIKTOK_PLATFORM_ID } },
  });
  if (!account || account.status === 'revoked') {
    throw new Error('TikTok account is not connected');
  }
  const staleClaim = account.status === 'refreshing' && claimIsStale(account.updatedAt);
  if (account.status === 'refreshing' && !staleClaim) {
    return waitForWinningRefresh(client, userId);
  }
  if (account.status !== 'connected' && !staleClaim) {
    throw new Error('TikTok authorization has expired; reconnect TikTok in Settings');
  }

  if (account.status === 'connected' && isAccessTokenUsable(account.expiresAt)) {
    return decryptSecret(account.encryptedAccessToken, ACCESS_TOKEN_PURPOSE);
  }

  if (!account.encryptedRefreshToken) {
    await client.platformAccount.updateMany({
      where: { id: account.id, status: account.status, updatedAt: account.updatedAt },
      data: { status: 'expired' },
    });
    throw new Error('TikTok authorization has expired; reconnect TikTok in Settings');
  }

  const claim = await client.platformAccount.updateMany({
    where: {
      id: account.id,
      status: account.status,
      encryptedRefreshToken: account.encryptedRefreshToken,
      updatedAt: account.updatedAt,
    },
    data: { status: 'refreshing' },
  });
  if (claim.count !== 1) {
    return waitForWinningRefresh(client, userId);
  }

  const claimedRow = {
    id: account.id,
    status: 'refreshing',
    encryptedRefreshToken: account.encryptedRefreshToken,
    connectedAt: account.connectedAt,
  };

  let tokens: TikTokTokenResponse;
  try {
    tokens = await refreshTikTokAccessToken(
      decryptSecret(account.encryptedRefreshToken, REFRESH_TOKEN_PURPOSE)
    );
  } catch (error) {
    const definitive = isDefinitiveTikTokAuthorizationError(error);
    await client.platformAccount.updateMany({
      where: claimedRow,
      data: definitive
        ? { status: 'expired', encryptedRefreshToken: null }
        : { status: 'connected' },
    });
    if (definitive) {
      throw new Error('TikTok authorization has expired; reconnect TikTok in Settings', {
        cause: error,
      });
    }
    throw error;
  }

  const update = await client.platformAccount.updateMany({
    where: claimedRow,
    data: {
      encryptedAccessToken: encryptSecret(tokens.access_token, ACCESS_TOKEN_PURPOSE),
      encryptedRefreshToken: encryptSecret(tokens.refresh_token, REFRESH_TOKEN_PURPOSE),
      tokenType: (tokens.token_type ?? account.tokenType).toLowerCase(),
      scopes: tokens.scope ?? account.scopes,
      expiresAt: tokenExpiry(tokens),
      refreshedAt: new Date(),
      status: 'connected',
    },
  });
  if (update.count !== 1) {
    throw new Error('TikTok account changed while its authorization was refreshing');
  }
  return tokens.access_token;
}

/**
 * Removes the stored authorization, then revokes it at TikTok on a best-effort
 * basis. A failed revoke at TikTok does not keep the tokens here.
 */
export async function disconnectTikTokAccount(userId: string): Promise<boolean> {
  const client = getClient();
  const account = await client.platformAccount.findUnique({
    where: { userId_platform: { userId, platform: TIKTOK_PLATFORM_ID } },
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

  try {
    let accessToken: string | null = null;
    if (account.encryptedAccessToken && isAccessTokenUsable(account.expiresAt)) {
      accessToken = decryptSecret(account.encryptedAccessToken, ACCESS_TOKEN_PURPOSE);
    } else if (account.encryptedRefreshToken) {
      // The access token has lapsed but the authorization lives on with the
      // refresh token; get a fresh access token only to revoke it.
      const tokens = await refreshTikTokAccessToken(
        decryptSecret(account.encryptedRefreshToken, REFRESH_TOKEN_PURPOSE)
      );
      accessToken = tokens.access_token;
    }
    if (accessToken) await revokeTikTokToken(accessToken);
  } catch (error) {
    console.warn('[TikTok] Could not revoke the authorization at TikTok', {
      error: errorMessage(error),
    });
  }
  return true;
}
