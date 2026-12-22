/** Where OmniPost remembers which vault connection posts to which platform. */
import type { PrismaClient } from '@prisma/client';
import prisma from '@/lib/db/prisma';
import { deleteVaultConnection, type VaultConnection, type VaultTarget } from './client';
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
  return {
    accountId: row.providerAccountId,
    fetchImpl: createVaultFetch({
      userId,
      connectionId: row.vaultConnectionId,
      label: LABELS[platform],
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
 * Remembers a connection the vault just made and forgets any token OmniPost held
 * for the same platform. The old token isn't revoked at the platform: several
 * platforms end the whole authorization then, including the new one.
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
  const now = new Date();

  try {
    await client.$transaction(async transaction => {
      for (const platform of platforms) {
        const row = before.find(entry => entry.platform === platform);
        const entry = chosen.find(candidate => candidate.platform === platform);
        if (!entry && (!row || row.status === 'revoked')) continue;
        const data = entry
          ? {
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
            }
          : {
              encryptedAccessToken: '',
              encryptedRefreshToken: null,
              status: 'revoked',
              revokedAt: now,
              vaultConnectionId: null,
              vaultTargetId: null,
            };
        if (row) {
          const update = await transaction.platformAccount.updateMany({
            where: { id: row.id, updatedAt: row.updatedAt },
            data,
          });
          if (update.count !== 1) throw new VaultAccountConflictError();
        } else if (entry) {
          await transaction.platformAccount.create({
            data: {
              userId,
              platform,
              providerAccountId: accountIdFor(connection.id, entry.targetId),
              encryptedAccessToken: '',
              scopes: connection.scopes.join(' '),
              ...data,
            },
          });
        }
      }
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) throw new VaultAccountConflictError();
    throw error;
  }

  // A different account now takes this platform's place, so end the earlier connection.
  const replaced = new Set(
    before
      .filter(isVaultHeld)
      .map(row => row.vaultConnectionId)
      .filter((id): id is string => id !== null && id !== connection.id)
  );
  for (const id of replaced) {
    try {
      await deleteVaultConnection(userId, id);
    } catch (error) {
      console.warn('[Vault] The replaced connection could not be ended', {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
    }
  }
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
  if (!getVaultConfig()) return null;
  const client = getClient();
  const rows = await client.platformAccount.findMany({
    where: { userId, platform: { in: [...PLATFORMS[provider]] }, status: { not: 'revoked' } },
  });
  const held = rows.filter(isVaultHeld);
  if (held.length === 0) return null;
  let cleared = 0;
  for (const id of new Set(held.map(row => row.vaultConnectionId))) {
    if (!id) continue;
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
  return cleared > 0;
}

/** Marks a vault connection the platform no longer accepts, so Settings offers Reconnect. */
export async function markVaultAccountExpired(
  userId: string,
  platform: StoredPlatform
): Promise<void> {
  await getClient().platformAccount.updateMany({
    where: { userId, platform, status: 'connected', encryptedAccessToken: '' },
    data: { status: 'expired' },
  });
}
