/**
 * The person's Identity sign-in, kept so OmniPost can prove to the vault
 * whose account a call is for, including when a scheduled post runs while the
 * person is away.
 *
 * Identity's access tokens last 15 minutes. Its refresh tokens work once, and a
 * second use ends the sign-in, so only one worker renews at a time: it claims
 * the row, and the others wait for its result.
 *
 * Each sign-in records its provider. When the vault moves to another provider, the
 * old sign-ins stop counting, and their tokens are never sent to the new one.
 */
import type { PrismaClient } from '@prisma/client';
import prisma from '@/lib/db/prisma';
import { IdentityRefreshError, refreshIdentityTokens } from '@/lib/auth/identity-provider';
import { decryptSecret, encryptSecret } from '@/lib/platforms/x/crypto';
import { vaultIdentityProviderId } from './config';

const REFRESH_TOKEN_PURPOSE = 'identity-refresh-token';
const ACCESS_TOKEN_PURPOSE = 'identity-access-token';
/** Renew when the access token has less than this left. */
const EXPIRY_MARGIN_MS = 60_000;
/** A renewal claim older than this was abandoned by a worker that died. */
const CLAIM_TTL_MS = 60_000;
const SAVE_ATTEMPTS = 4;
const WAIT_ATTEMPTS = 60;
const WAIT_DELAY_MS = 250;
/** Identity ends a sign-in after seven idle days; renewing daily keeps scheduled posts working. */
export const KEEP_ALIVE_AFTER_MS = 24 * 60 * 60_000;

export interface IdentityTokens {
  accessToken: string;
  refreshToken: string;
  /** Seconds until the access token expires. */
  expiresIn: number;
}

/** The person has to sign in to OmniPost again before the vault will act for them. */
export class PersonSignInRequiredError extends Error {
  constructor() {
    super('Sign in to OmniPost again so it can post for you');
    this.name = 'PersonSignInRequiredError';
  }
}

function getClient(): PrismaClient {
  if (!prisma) throw new Error('Identity session persistence is not configured');
  return prisma;
}

function wait(milliseconds: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

function sealed(tokens: IdentityTokens) {
  const now = Date.now();
  return {
    encryptedRefreshToken: encryptSecret(tokens.refreshToken, REFRESH_TOKEN_PURPOSE),
    encryptedAccessToken: encryptSecret(tokens.accessToken, ACCESS_TOKEN_PURPOSE),
    accessExpiresAt: new Date(now + tokens.expiresIn * 1000),
    status: 'active',
    renewedAt: new Date(now),
  };
}

export async function savePersonSession(userId: string, tokens: IdentityTokens): Promise<void> {
  const data = { ...sealed(tokens), provider: vaultIdentityProviderId() };
  await getClient().identitySession.upsert({
    where: { userId },
    create: { userId, ...data },
    update: data,
  });
}

function isUsable<T extends { status: string; provider: string }>(session: T | null): session is T {
  return Boolean(
    session && session.status !== 'signed_out' && session.provider === vaultIdentityProviderId()
  );
}

/** Whether the person has a sign-in the vault can use, without renewing it. */
export async function hasPersonSession(userId: string): Promise<boolean> {
  const session = await getClient().identitySession.findUnique({
    where: { userId },
    select: { status: true, provider: true },
  });
  return isUsable(session);
}

/**
 * The person's vault-bound access token, renewed first when it is about to
 * expire (or when `renewAlways` is set, to keep an idle sign-in alive).
 */
export async function getPersonToken(
  userId: string,
  options: { renewAlways?: boolean } = {}
): Promise<string> {
  const client = getClient();
  for (let attempt = 0; attempt < WAIT_ATTEMPTS; attempt += 1) {
    const session = await client.identitySession.findUnique({ where: { userId } });
    if (!isUsable(session)) throw new PersonSignInRequiredError();

    const claimed = session.status === 'renewing';
    if (claimed && session.updatedAt.getTime() > Date.now() - CLAIM_TTL_MS) {
      await wait(WAIT_DELAY_MS);
      continue;
    }
    const fresh = session.accessExpiresAt.getTime() > Date.now() + EXPIRY_MARGIN_MS;
    // After waiting for another worker, its new token is good enough.
    if (!claimed && fresh && (!options.renewAlways || attempt > 0)) {
      return decryptSecret(session.encryptedAccessToken, ACCESS_TOKEN_PURPOSE);
    }

    const claim = await client.identitySession.updateMany({
      where: { userId, status: session.status, updatedAt: session.updatedAt },
      data: { status: 'renewing' },
    });
    if (claim.count !== 1) continue;
    return renew(client, userId, session.encryptedRefreshToken);
  }
  throw new Error('The Identity sign-in is still being renewed');
}

async function renew(
  client: PrismaClient,
  userId: string,
  encryptedRefreshToken: string
): Promise<string> {
  // A new sign-in replaces the refresh token, so matching on it keeps this
  // renewal from overwriting that sign-in.
  const claimed = { userId, status: 'renewing', encryptedRefreshToken };
  let tokens: IdentityTokens;
  try {
    tokens = await refreshIdentityTokens(
      decryptSecret(encryptedRefreshToken, REFRESH_TOKEN_PURPOSE)
    );
  } catch (error) {
    const ended = error instanceof IdentityRefreshError && error.definitive;
    await client.identitySession.updateMany({
      where: claimed,
      data: { status: ended ? 'signed_out' : 'active' },
    });
    if (ended) throw new PersonSignInRequiredError();
    throw error;
  }
  // The old refresh token is spent, so losing the new one ends the sign-in.
  const data = sealed(tokens);
  for (let attempt = 1; ; attempt += 1) {
    try {
      await client.identitySession.updateMany({ where: claimed, data });
      return tokens.accessToken;
    } catch (error) {
      if (attempt >= SAVE_ATTEMPTS) throw error;
      await wait(WAIT_DELAY_MS * attempt);
    }
  }
}

/**
 * Renews sign-ins nobody has used for a day, a few per scheduler run. Without
 * this, a post scheduled more than a week ahead would find its sign-in expired.
 */
export async function keepPersonSessionsAlive(limit = 5): Promise<number> {
  const idle = await getClient().identitySession.findMany({
    where: {
      status: { not: 'signed_out' },
      provider: vaultIdentityProviderId(),
      renewedAt: { lt: new Date(Date.now() - KEEP_ALIVE_AFTER_MS) },
    },
    orderBy: { renewedAt: 'asc' },
    take: limit,
    select: { userId: true },
  });
  let renewed = 0;
  for (const { userId } of idle) {
    try {
      await getPersonToken(userId, { renewAlways: true });
      renewed += 1;
    } catch (error) {
      console.warn('[Vault] An idle Identity sign-in could not be renewed', {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
    }
  }
  return renewed;
}
