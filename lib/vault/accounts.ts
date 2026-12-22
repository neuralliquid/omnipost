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

/**
 * Remembers a connection the vault just made and forgets any token OmniPost held
 * for the same platform. The old token isn't revoked at the platform: several
 * platforms end the whole authorization then, including the new one.
 */
export async function saveVaultAccounts(
  userId: string,
  connection: VaultConnection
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
  const now = new Date();
  const dropped = platforms.filter(platform => !chosen.some(entry => entry.platform === platform));

  await client.$transaction([
    ...chosen.map(entry => {
      const data = {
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
      };
      return client.platformAccount.upsert({
        where: { userId_platform: { userId, platform: entry.platform } },
        create: { userId, platform: entry.platform, ...data },
        update: data,
      });
    }),
    client.platformAccount.updateMany({
      where: { userId, platform: { in: dropped }, status: { not: 'revoked' } },
      data: {
        encryptedAccessToken: '',
        encryptedRefreshToken: null,
        status: 'revoked',
        revokedAt: now,
        vaultConnectionId: null,
        vaultTargetId: null,
      },
    }),
  ]);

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
  for (const id of new Set(held.map(row => row.vaultConnectionId))) {
    if (id) await deleteVaultConnection(userId, id);
  }
  const update = await client.platformAccount.updateMany({
    where: { id: { in: held.map(row => row.id) } },
    data: {
      status: 'revoked',
      revokedAt: new Date(),
      vaultConnectionId: null,
      vaultTargetId: null,
    },
  });
  return update.count > 0;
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
