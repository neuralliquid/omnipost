import type { PrismaClient } from '@prisma/client';
import prisma from '@/lib/db/prisma';
import { decryptSecret, encryptSecret } from '@/lib/platforms/x/crypto';
import { META_INSTAGRAM_PLATFORM_ID, META_PLATFORM_ID } from './config';
import type { MetaInstagramAccount, MetaPage } from './oauth';

const PAGE_TOKEN_PURPOSE = 'meta-page-access-token';

export type MetaPlatformId = typeof META_PLATFORM_ID | typeof META_INSTAGRAM_PLATFORM_ID;

export interface MetaPublishingAccount {
  accessToken: string;
  /** The Facebook Page id, or the Instagram professional account's user id. */
  accountId: string;
}

function getClient(): PrismaClient {
  if (!prisma) {
    throw new Error('Platform account persistence is not configured');
  }
  return prisma;
}

function platformLabel(platform: MetaPlatformId): string {
  return platform === META_INSTAGRAM_PLATFORM_ID ? 'Instagram' : 'Facebook';
}

/**
 * Picks the Page to connect. OmniPost stores one Facebook Page and one Instagram
 * account per user, so when the member grants several Pages it takes the first
 * Page that has a linked Instagram professional account, or else the first Page.
 * Choosing among several Pages needs a picker in the settings page.
 */
export function chooseMetaPage(pages: readonly MetaPage[]): MetaPage | null {
  return pages.find(page => page.instagramAccount) ?? pages[0] ?? null;
}

/**
 * Stores the Page as the user's Facebook account and, when the Page has a linked
 * Instagram professional account, that account as the user's Instagram account.
 * Both publish with the Page access token. A Page token read with a long-lived
 * user token does not expire, so expiresAt is null; Meta invalidates it when the
 * member changes their password, loses their Page role or removes the app.
 */
export async function saveMetaAccounts(
  userId: string,
  page: MetaPage,
  igAccount: MetaInstagramAccount | null,
  grantedScopes: readonly string[]
) {
  const client = getClient();
  const now = new Date();
  const common = {
    encryptedRefreshToken: null,
    tokenType: 'bearer',
    scopes: grantedScopes.join(' '),
    expiresAt: null,
    status: 'connected',
    connectedAt: now,
    refreshedAt: null,
    revokedAt: null,
  };
  const pageData = {
    ...common,
    providerAccountId: page.id,
    providerUsername: page.name,
    encryptedAccessToken: encryptSecret(page.accessToken, PAGE_TOKEN_PURPOSE),
  };

  const pageWrite = client.platformAccount.upsert({
    where: { userId_platform: { userId, platform: META_PLATFORM_ID } },
    create: { userId, platform: META_PLATFORM_ID, ...pageData },
    update: pageData,
  });

  if (igAccount) {
    const instagramData = {
      ...common,
      providerAccountId: igAccount.id,
      providerUsername: igAccount.username ?? null,
      encryptedAccessToken: encryptSecret(page.accessToken, PAGE_TOKEN_PURPOSE),
    };
    return client.$transaction([
      pageWrite,
      client.platformAccount.upsert({
        where: { userId_platform: { userId, platform: META_INSTAGRAM_PLATFORM_ID } },
        create: { userId, platform: META_INSTAGRAM_PLATFORM_ID, ...instagramData },
        update: instagramData,
      }),
    ]);
  }

  return client.$transaction([
    pageWrite,
    client.platformAccount.updateMany({
      where: { userId, platform: META_INSTAGRAM_PLATFORM_ID, status: { not: 'revoked' } },
      data: { encryptedAccessToken: '', status: 'revoked', revokedAt: now },
    }),
  ]);
}

export async function getMetaPublishingAccount(
  userId: string,
  platform: MetaPlatformId
): Promise<MetaPublishingAccount> {
  const account = await getClient().platformAccount.findUnique({
    where: { userId_platform: { userId, platform } },
  });
  if (!account || account.status !== 'connected' || !account.encryptedAccessToken) {
    throw new Error(`${platformLabel(platform)} account is not connected`);
  }
  return {
    accessToken: decryptSecret(account.encryptedAccessToken, PAGE_TOKEN_PURPOSE),
    accountId: account.providerAccountId,
  };
}

/**
 * Removes the stored Facebook Page and Instagram authorizations. The member's
 * user token is not stored, so the app's grant itself stays in their Facebook
 * settings (Business Integrations) until they remove it there.
 */
export async function disconnectMetaAccounts(userId: string): Promise<boolean> {
  const update = await getClient().platformAccount.updateMany({
    where: {
      userId,
      platform: { in: [META_PLATFORM_ID, META_INSTAGRAM_PLATFORM_ID] },
      status: { not: 'revoked' },
    },
    data: {
      encryptedAccessToken: '',
      encryptedRefreshToken: null,
      status: 'revoked',
      revokedAt: new Date(),
    },
  });
  return update.count > 0;
}
