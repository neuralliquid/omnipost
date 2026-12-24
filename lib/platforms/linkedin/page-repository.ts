/** The company Page a person posts as, stored beside their profile connection. */
import type { PrismaClient } from '@prisma/client';
import prisma from '@/lib/db/prisma';
import { decryptSecret } from '@/lib/platforms/x/crypto';
import { LinkedInRequestError, type LinkedInTokenResponse, revokeLinkedInToken } from './oauth';
import {
  getLinkedInPageOAuthConfig,
  LINKEDIN_PAGE_PLATFORM_ID,
  type LinkedInPage,
  listLinkedInPages,
} from './pages';
import {
  disconnectLinkedInAccount,
  getLinkedInConnectionBaseline,
  getLinkedInConnectionStatus,
  getLinkedInPublishingAccount,
  type LinkedInAccountKind,
  markLinkedInAuthorizationRejected,
  saveLinkedInAccount,
} from './repository';

/** Stands in for the Page id until one is chosen, since the column needs a unique value. */
const noPageId = (userId: string) => `none:${userId}`;

export const LINKEDIN_PAGE_ACCOUNT: LinkedInAccountKind = {
  platform: LINKEDIN_PAGE_PLATFORM_ID,
  label: 'LinkedIn Page',
  tokenPurpose: 'linkedin-page-access-token',
  revoke: token => revokeLinkedInToken(token, getLinkedInPageOAuthConfig()),
  releasedAccountId: noPageId,
};

function getClient(): PrismaClient {
  if (!prisma) throw new Error('Platform account persistence is not configured');
  return prisma;
}

export const getLinkedInPageConnectionBaseline = (userId: string) =>
  getLinkedInConnectionBaseline(userId, LINKEDIN_PAGE_ACCOUNT);
export const getLinkedInPageConnectionStatus = (userId: string) =>
  getLinkedInConnectionStatus(userId, LINKEDIN_PAGE_ACCOUNT);
export const getLinkedInPagePublishingAccount = (userId: string) =>
  getLinkedInPublishingAccount(userId, LINKEDIN_PAGE_ACCOUNT);
export const disconnectLinkedInPage = (userId: string) =>
  disconnectLinkedInAccount(userId, LINKEDIN_PAGE_ACCOUNT);

/** Another OmniPost user already posts as this Page; one Page belongs to one user. */
async function isPageTaken(userId: string, pageId: string): Promise<boolean> {
  const taken = await getClient().platformAccount.count({
    where: {
      platform: LINKEDIN_PAGE_PLATFORM_ID,
      providerAccountId: pageId,
      userId: { not: userId },
    },
  });
  return taken > 0;
}

export type LinkedInPageSaveOutcome = 'connected' | 'choose_page' | 'page_in_use';

/**
 * Stores a new Page login. It keeps the Page posts already go to, or takes the
 * only Page there is. With several, nothing is guessed: the person chooses one,
 * and nothing can be posted until they do.
 */
export async function saveLinkedInPageLogin(
  userId: string,
  tokens: LinkedInTokenResponse,
  pages: readonly LinkedInPage[],
  baseline: string | null
): Promise<LinkedInPageSaveOutcome> {
  const existing = await getClient().platformAccount.findUnique({
    where: { userId_platform: { userId, platform: LINKEDIN_PAGE_PLATFORM_ID } },
    select: { providerAccountId: true },
  });
  const page =
    pages.find(candidate => candidate.id === existing?.providerAccountId) ??
    (pages.length === 1 ? pages[0] : null);
  const taken = page ? await isPageTaken(userId, page.id) : false;

  if (page && !taken) {
    await saveLinkedInAccount(userId, page, tokens, baseline, LINKEDIN_PAGE_ACCOUNT);
    return 'connected';
  }
  await saveLinkedInAccount(
    userId,
    { id: noPageId(userId), name: '' },
    tokens,
    baseline,
    LINKEDIN_PAGE_ACCOUNT,
    'needs_page'
  );
  return taken ? 'page_in_use' : 'choose_page';
}

export type LinkedInPageChoices =
  | { state: 'ready'; pages: LinkedInPage[]; selectedId: string | null }
  | { state: 'disconnected' };

async function readPages(userId: string) {
  const account = await getClient().platformAccount.findUnique({
    where: { userId_platform: { userId, platform: LINKEDIN_PAGE_PLATFORM_ID } },
  });
  const status = await getLinkedInPageConnectionStatus(userId);
  if (!account || (status.status !== 'connected' && status.status !== 'needs_page')) return null;
  try {
    const pages = await listLinkedInPages(
      decryptSecret(account.encryptedAccessToken, LINKEDIN_PAGE_ACCOUNT.tokenPurpose)
    );
    return { account, pages };
  } catch (error) {
    if (!(error instanceof LinkedInRequestError) || error.status !== 401) throw error;
    await markLinkedInAuthorizationRejected({
      accountId: account.id,
      accountUpdatedAt: account.updatedAt,
    });
    return null;
  }
}

/** The Pages the person can pick from now, read from LinkedIn. */
export async function getLinkedInPageChoices(userId: string): Promise<LinkedInPageChoices> {
  const current = await readPages(userId);
  if (!current) return { state: 'disconnected' };
  const selected = current.pages.find(page => page.id === current.account.providerAccountId);
  return { state: 'ready', pages: current.pages, selectedId: selected?.id ?? null };
}

export type LinkedInPageSelection =
  | { state: 'selected'; page: LinkedInPage }
  | { state: 'disconnected' | 'not_allowed' | 'in_use' | 'changed' };

/** Chooses the Page to post as, after LinkedIn confirms the person may post as it. */
export async function selectLinkedInPage(
  userId: string,
  pageId: string
): Promise<LinkedInPageSelection> {
  const current = await readPages(userId);
  if (!current) return { state: 'disconnected' };
  const page = current.pages.find(candidate => candidate.id === pageId);
  if (!page) return { state: 'not_allowed' };
  if (await isPageTaken(userId, page.id)) return { state: 'in_use' };
  try {
    const update = await getClient().platformAccount.updateMany({
      where: {
        id: current.account.id,
        updatedAt: current.account.updatedAt,
        status: { in: ['connected', 'needs_page'] },
      },
      data: { providerAccountId: page.id, providerUsername: page.name, status: 'connected' },
    });
    return update.count === 1 ? { state: 'selected', page } : { state: 'changed' };
  } catch (error) {
    // Another user took the Page between the check and the write.
    if ((error as { code?: unknown } | null)?.code === 'P2002') return { state: 'in_use' };
    throw error;
  }
}
