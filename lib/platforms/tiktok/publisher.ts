import { PlatformHttpError } from '@/lib/scheduler/errors';
import type { PlatformPublishResult, ScheduledJob } from '@/lib/scheduler/types';
import { isTikTokAppAudited } from './config';
import { fetchTikTokIdentity, TikTokRequestError } from './oauth';
import { publishTikTokPost, TIKTOK_CAPTION_MAX_LENGTH } from './publish';
import { getValidTikTokAccessToken } from './repository';
import { getVaultPublishingAccount } from '@/lib/vault/accounts';
import { VAULT_HELD_TOKEN } from '@/lib/vault/held-token';

export const TIKTOK_MAX_LENGTH = TIKTOK_CAPTION_MAX_LENGTH;

export interface TikTokPublisherDependencies {
  getAccessToken: typeof getValidTikTokAccessToken;
  getIdentity: typeof fetchTikTokIdentity;
  publish: typeof publishTikTokPost;
  isAudited: () => boolean;
  resolveVaultAccount: typeof getVaultPublishingAccount;
}

const defaultDependencies: TikTokPublisherDependencies = {
  getAccessToken: getValidTikTokAccessToken,
  getIdentity: fetchTikTokIdentity,
  publish: publishTikTokPost,
  isAudited: isTikTokAppAudited,
  resolveVaultAccount: getVaultPublishingAccount,
};

const STATUS_BY_CODE: Record<string, number> = {
  access_token_invalid: 401,
  rate_limit_exceeded: 429,
};

export function toTikTokPlatformError(error: TikTokRequestError): PlatformHttpError {
  const status = (error.code && STATUS_BY_CODE[error.code]) || error.status;
  return new PlatformHttpError('TikTok', status, error.providerMessage ?? error.code);
}

/**
 * Publishes a job to the owner's TikTok account. A post that went out as
 * SELF_ONLY (always the case before TikTok's audit) is only visible to the
 * creator; the result says so in `privacy`, `isPrivate` and `notice`.
 */
export async function publishToTikTok(
  userId: string,
  content: ScheduledJob['content'],
  dependencies: Partial<TikTokPublisherDependencies> = {},
  targetAccountId?: string
): Promise<PlatformPublishResult> {
  const deps = { ...defaultDependencies, ...dependencies };
  try {
    const vault = await deps.resolveVaultAccount(userId, 'tiktok');
    const accessToken = vault ? VAULT_HELD_TOKEN : await deps.getAccessToken(userId);
    if (targetAccountId) {
      // The job was approved for one TikTok account; check the token belongs to it
      // right before posting, so a reconnect to another account can't receive it.
      // A vault connection always belongs to one TikTok account, so its id is enough.
      const connectedId = vault ? vault.accountId : (await deps.getIdentity(accessToken)).id;
      if (connectedId !== targetAccountId) {
        throw new TikTokRequestError(
          409,
          'account_changed',
          'The connected TikTok account is not the one this post was scheduled for. Schedule it again.'
        );
      }
    }
    const outcome = await deps.publish(accessToken, content, {
      audited: deps.isAudited(),
      ...(vault ? { fetch: vault.fetchImpl } : {}),
    });
    const isPrivate = outcome.privacy === 'SELF_ONLY';
    const notices: string[] = [];
    if (isPrivate) {
      notices.push(
        'Posted to TikTok as private (only the account owner can see it) because the TikTok app has not passed TikTok’s audit or the account does not allow public posts.'
      );
    }
    return {
      id: outcome.platformPostId,
      url: outcome.url,
      privacy: outcome.privacy,
      isPrivate,
      ...(notices.length > 0 ? { notice: notices.join(' ') } : {}),
      platformData: {
        publishId: outcome.publishId,
        publicPostId: outcome.publicPostId,
        privacyLevel: outcome.privacy,
        mediaType: outcome.mediaType,
        status: outcome.status,
        creatorUsername: outcome.creatorUsername,
      },
    };
  } catch (error) {
    if (error instanceof TikTokRequestError) throw toTikTokPlatformError(error);
    throw error;
  }
}
