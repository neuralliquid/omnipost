import { AccountChangedError, PlatformHttpError } from '@/lib/scheduler/errors';
import type { PlatformPublishResult } from '@/lib/scheduler/types';
import { META_INSTAGRAM_PLATFORM_ID, META_PLATFORM_ID } from './config';
import { MetaRequestError } from './oauth';
import {
  FACEBOOK_CAPTION_MAX_LENGTH,
  INSTAGRAM_CAPTION_MAX_LENGTH,
  type MetaPublishContent,
  type MetaPublishDependencies,
  type MetaPublishedPost,
  type MetaPublishTarget,
  publishFacebookPagePost,
  publishInstagramMedia,
} from './publish';
import { getMetaPublishingAccount, type MetaPlatformId } from './repository';
import { getVaultPublishingAccount } from '@/lib/vault/accounts';
import { VAULT_HELD_ACCOUNT, VAULT_HELD_TOKEN } from '@/lib/vault/held-token';

export const FACEBOOK_MAX_LENGTH = FACEBOOK_CAPTION_MAX_LENGTH;
export const INSTAGRAM_MAX_LENGTH = INSTAGRAM_CAPTION_MAX_LENGTH;

export interface MetaPublisherDependencies extends MetaPublishDependencies {
  resolveAccount?: typeof getMetaPublishingAccount;
  resolveVaultAccount?: typeof getVaultPublishingAccount;
}

/** Graph error codes for an invalid or expired token (190) or session (102). */
const TOKEN_ERROR_CODES = new Set([102, 190]);
/** Graph error codes for app, user, Page and custom rate limits. */
const RATE_LIMIT_CODES = new Set([4, 17, 32, 613, 80001, 80002]);
/** Graph error codes for temporary service problems. */
const TRANSIENT_CODES = new Set([1, 2]);

/**
 * Graph answers most failures with HTTP 400 and puts the cause in error.code, so
 * map the code to the status the scheduler's retry logic understands.
 */
export function metaErrorStatus(error: MetaRequestError): number {
  const { code } = error;
  if (code !== undefined) {
    if (TOKEN_ERROR_CODES.has(code)) return 401;
    if (code === 10 || (code >= 200 && code <= 299)) return 403;
    if (RATE_LIMIT_CODES.has(code)) return 429;
    if (TRANSIENT_CODES.has(code)) return 503;
  }
  if (error.transient && error.status < 500) return 503;
  return error.status;
}

async function publishWith(
  label: 'Facebook' | 'Instagram',
  account: MetaPublishTarget,
  publish: () => Promise<MetaPublishedPost>
): Promise<PlatformPublishResult> {
  try {
    const post = await publish();
    return {
      id: post.platformPostId,
      url: post.url,
      platformData: { id: post.platformPostId, accountId: account.accountId },
    };
  } catch (error) {
    if (error instanceof MetaRequestError) {
      throw new PlatformHttpError(label, metaErrorStatus(error), error.providerMessage);
    }
    throw error;
  }
}

/**
 * The account to post with: through the vault when it holds the token, else
 * OmniPost's own. It must still be the account the job was scheduled for, since a
 * reconnect can land after the scheduler's own check.
 */
async function resolveTarget(
  userId: string,
  platform: MetaPlatformId,
  dependencies: MetaPublisherDependencies,
  targetAccountId?: string
): Promise<{ account: MetaPublishTarget; dependencies: MetaPublishDependencies }> {
  const {
    resolveAccount = getMetaPublishingAccount,
    resolveVaultAccount = getVaultPublishingAccount,
    ...publishDependencies
  } = dependencies;
  const vault = await resolveVaultAccount(userId, platform);
  const direct = vault ? null : await resolveAccount(userId, platform);
  const accountId = vault?.accountId ?? direct?.accountId;
  if (targetAccountId && accountId !== targetAccountId) {
    throw new AccountChangedError(platform === META_PLATFORM_ID ? 'Facebook' : 'Instagram');
  }
  if (!vault) {
    return {
      account: direct as MetaPublishTarget,
      dependencies: publishDependencies,
    };
  }
  return {
    account: { accessToken: VAULT_HELD_TOKEN, accountId: VAULT_HELD_ACCOUNT },
    dependencies: { ...publishDependencies, fetchImpl: vault.fetchImpl },
  };
}

export async function publishToFacebook(
  userId: string,
  content: MetaPublishContent,
  dependencies: MetaPublisherDependencies = {},
  targetAccountId?: string
): Promise<PlatformPublishResult> {
  const target = await resolveTarget(userId, META_PLATFORM_ID, dependencies, targetAccountId);
  return publishWith('Facebook', target.account, () =>
    publishFacebookPagePost(target.account, content, target.dependencies)
  );
}

export async function publishToInstagram(
  userId: string,
  content: MetaPublishContent,
  dependencies: MetaPublisherDependencies = {},
  targetAccountId?: string
): Promise<PlatformPublishResult> {
  const target = await resolveTarget(
    userId,
    META_INSTAGRAM_PLATFORM_ID,
    dependencies,
    targetAccountId
  );
  return publishWith('Instagram', target.account, () =>
    publishInstagramMedia(target.account, content, target.dependencies)
  );
}
