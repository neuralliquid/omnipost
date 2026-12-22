/** Where OmniPost remembers which vault connection posts to which platform. */
import type { PrismaClient } from '@prisma/client';
import prisma from '@/lib/db/prisma';
import { revokeDisplacedXAuthorization } from '@/lib/platforms/x/repository';
import {
  deleteVaultConnection,
  listVaultConnections,
  type VaultConnection,
  type VaultTarget,
  VaultUnreachableError,
} from './client';
import { getVaultConfig, type VaultProvider } from './config';
import { createVaultFetch } from './fetch';

type StoredPlatform = 'twitter' | 'linkedin' | 'tiktok' | 'facebook' | 'instagram';

const PLATFORMS: Record<VaultProvider, readonly StoredPlatform[]> = {
  x: ['twitter'],
  linkedin: ['linkedin'],
  tiktok: ['tiktok'],
  meta: ['facebook', 'instagram'],
};

const LABELS: Record<StoredPlatform, string> = {
  twitter: 'X',
  linkedin: 'LinkedIn',
  tiktok: 'TikTok',
  facebook: 'Facebook',
  instagram: 'Instagram',
};

function getClient(): PrismaClient {
  if (!prisma) throw new Error('Platform account persistence is not configured');
  return prisma;
}

/**
 * The account id scheduled posts are bound to. The vault never re-points a
 * connection or target to another account, so its opaque id serves.
 */
function accountIdFor(connectionId: string, targetId?: string | null): string {
  return `vault:${targetId ?? connectionId}`;
}

/** A row is the vault's only while OmniPost holds no token of its own for it. */
function isVaultHeld(row: { vaultConnectionId: string | null; encryptedAccessToken: string }) {
  return Boolean(row.vaultConnectionId) && !row.encryptedAccessToken;
}

export interface VaultPublishingAccount {
  accountId: string;
  fetchImpl: typeof fetch;
}

/** How to post through the vault, or null when OmniPost holds this account's token itself. */
export async function getVaultPublishingAccount(
  userId: string,
  platform: StoredPlatform
): Promise<VaultPublishingAccount | null> {
  if (!getVaultConfig()) return null;
  const row = await getClient().platformAccount.findUnique({
    where: { userId_platform: { userId, platform } },
  });
  if (!row || row.status === 'revoked' || !isVaultHeld(row) || !row.vaultConnectionId) return null;
  const connectionId = row.vaultConnectionId;
  return {
    accountId: row.providerAccountId,
    fetchImpl: createVaultFetch({
      userId,
      connectionId,
      label: LABELS[platform],
      onConnectionEnded: () => markVaultConnectionExpired(userId, connectionId),
      ...(row.vaultTargetId ? { targetId: row.vaultTargetId } : {}),
      ...(platform === 'facebook' ? { targetKind: 'facebook_page' as const } : {}),
      ...(platform === 'instagram' ? { targetKind: 'instagram_account' as const } : {}),
    }),
  };
}

/**
 * Picks the Page to connect, as the direct Meta flow does: the first Page with a
 * linked Instagram account, or else the first Page.
 */
export function chooseVaultPage(
  targets: readonly VaultTarget[]
): { page: VaultTarget; instagram: VaultTarget | null } | null {
  const pages = targets.filter(target => target.kind === 'facebook_page');
  const instagramFor = (page: VaultTarget) =>
    targets.find(target => target.kind === 'instagram_account' && target.pageId === page.id) ??
    null;
  const page = pages.find(instagramFor) ?? pages[0];
  return page ? { page, instagram: instagramFor(page) } : null;
}

/** The stored accounts changed while a new connection was being made. */
export class VaultAccountConflictError extends Error {
  constructor() {
    super('The account changed while connecting; try connecting again');
    this.name = 'VaultAccountConflictError';
  }
}

function revisionOf(rows: readonly { platform: string; updatedAt: Date }[]): string {
  return rows
    .map(row => `${row.platform}@${row.updatedAt.toISOString()}`)
    .sort()
    .join(',');
}

/** The revision of the provider's stored accounts, captured when Connect starts. */
export async function getVaultConnectionBaseline(
  userId: string,
  provider: VaultProvider
): Promise<string> {
  const rows = await getClient().platformAccount.findMany({
    where: { userId, platform: { in: [...PLATFORMS[provider]] } },
    select: { platform: true, updatedAt: true },
  });
  return revisionOf(rows);
}

/** Whether a stored account still posts through this vault connection. */
export async function isVaultConnectionKept(
  userId: string,
  connectionId: string
): Promise<boolean> {
  const rows = await getClient().platformAccount.count({
    where: { userId, vaultConnectionId: connectionId },
  });
  return rows > 0;
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002'
  );
}

/**
 * The provider's live connections besides the ones named. OmniPost keeps one per
 * provider, so these are earlier ones that couldn't be ended when they were
 * replaced. Reading the vault's own list catches them on the next change.
 */
async function leftoverConnections(
  userId: string,
  provider: VaultProvider,
  known: ReadonlySet<string>
): Promise<string[]> {
  try {
    const live = await listVaultConnections(userId);
    return live.filter(row => row.provider === provider && !known.has(row.id)).map(row => row.id);
  } catch (error) {
    warnLeftover(error);
    return [];
  }
}

async function endLeftovers(userId: string, ids: readonly string[]): Promise<void> {
  for (const id of ids) {
    try {
      await deleteVaultConnection(userId, id);
    } catch (error) {
      warnLeftover(error);
    }
  }
}

function warnLeftover(error: unknown): void {
  console.warn('[Vault] An earlier connection could not be ended yet', {
    error: error instanceof Error ? error.message : 'Unknown error',
  });
}

/**
 * Remembers a connection the vault just made and forgets any token OmniPost held
 * for the same platform. X ends one token at a time, so its old token is revoked
 * first. The others aren't: revoking at Meta, for one, ends the whole
 * authorization, including the new one.
 *
 * Nothing is written when a Disconnect or another Connect changed the accounts
 * since this Connect started.
 */
export async function saveVaultAccounts(
  userId: string,
  connection: VaultConnection,
  baseline: string
): Promise<'connected' | 'no_page'> {
  const client = getClient();
  const chosen: { platform: StoredPlatform; name: string; targetId: string | null }[] = [];
  if (connection.provider === 'meta') {
    const pick = chooseVaultPage(connection.targets);
    if (!pick) return 'no_page';
    chosen.push({ platform: 'facebook', name: pick.page.displayName, targetId: pick.page.id });
    if (pick.instagram) {
      chosen.push({
        platform: 'instagram',
        name: pick.instagram.displayName.replace(/^@/, ''),
        targetId: pick.instagram.id,
      });
    }
  } else {
    const [platform] = PLATFORMS[connection.provider];
    chosen.push({ platform, name: connection.displayName, targetId: null });
  }

  const platforms = [...PLATFORMS[connection.provider]];
  const before = await client.platformAccount.findMany({
    where: { userId, platform: { in: platforms } },
  });
  if (revisionOf(before) !== baseline) throw new VaultAccountConflictError();
  const directX = before.find(row => row.platform === 'twitter' && !isVaultHeld(row));
  if (directX) await revokeDisplacedXAuthorization(directX);

  const now = new Date();
  const connected = (entry: { name: string; targetId: string | null }) => ({
    providerAccountId: accountIdFor(connection.id, entry.targetId),
    providerUsername: entry.name,
    encryptedAccessToken: '',
    encryptedRefreshToken: null,
    tokenType: 'vault',
    scopes: connection.scopes.join(' '),
    expiresAt: null,
    status: 'connected',
    connectedAt: now,
    refreshedAt: null,
    revokedAt: null,
    vaultConnectionId: connection.id,
    vaultTargetId: entry.targetId,
  });
  const revoked = {
    encryptedAccessToken: '',
    encryptedRefreshToken: null,
    status: 'revoked',
    revokedAt: now,
    vaultConnectionId: null,
    vaultTargetId: null,
  };

  try {
    await client.$transaction(async transaction => {
      for (const platform of platforms) {
        const row = before.find(entry => entry.platform === platform);
        const entry = chosen.find(candidate => candidate.platform === platform);
        if (row && (entry || row.status !== 'revoked')) {
          const update = await transaction.platformAccount.updateMany({
            where: { id: row.id, updatedAt: row.updatedAt },
            data: entry ? connected(entry) : revoked,
          });
          if (update.count !== 1) throw new VaultAccountConflictError();
        } else if (entry) {
          await transaction.platformAccount.create({
            data: { userId, platform, ...connected(entry) },
          });
        }
      }
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) throw new VaultAccountConflictError();
    throw error;
  }

  // Another account may have been connected before, so end that connection.
  const inUse = new Set([connection.id]);
  await endLeftovers(userId, await leftoverConnections(userId, connection.provider, inUse));
  return 'connected';
}

/**
 * Ends the provider's vault connection, or returns null when OmniPost holds the
 * token itself. The row is cleared only after the vault has let go of the token.
 */
export async function disconnectVaultAccounts(
  userId: string,
  provider: VaultProvider
): Promise<boolean | null> {
  const client = getClient();
  const rows = await client.platformAccount.findMany({
    where: { userId, platform: { in: [...PLATFORMS[provider]] }, status: { not: 'revoked' } },
  });
  const held = rows.filter(isVaultHeld);
  if (held.length === 0) return null;
  // Without the vault's settings its token can't be ended, so don't say it was.
  if (!getVaultConfig()) throw new VaultUnreachableError(false);

  // A Connect that started earlier must not finish while the vault is ending this.
  // One that finished since the rows were read is newer, so it is left alone.
  for (const row of held) {
    const claim = await client.platformAccount.updateMany({
      where: { id: row.id, updatedAt: row.updatedAt },
      data: { updatedAt: new Date() },
    });
    if (claim.count !== 1) return false;
  }
  const ids = new Set(held.flatMap(row => row.vaultConnectionId ?? []));
  const leftovers = await leftoverConnections(userId, provider, ids);
  let cleared = 0;
  for (const id of ids) {
    await deleteVaultConnection(userId, id);
    // Match on the connection that ended, so one made meanwhile is left alone.
    const update = await client.platformAccount.updateMany({
      where: { userId, vaultConnectionId: id },
      data: {
        status: 'revoked',
        revokedAt: new Date(),
        vaultConnectionId: null,
        vaultTargetId: null,
      },
    });
    cleared += update.count;
  }
  await endLeftovers(userId, leftovers);
  return cleared > 0;
}

/** Marks a connection the vault can no longer use, so Settings offers Reconnect. */
async function markVaultConnectionExpired(userId: string, connectionId: string): Promise<void> {
  await getClient().platformAccount.updateMany({
    where: { userId, vaultConnectionId: connectionId, status: 'connected' },
    data: { status: 'expired' },
  });
}
