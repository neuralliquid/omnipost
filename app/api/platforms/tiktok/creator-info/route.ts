import { NextResponse } from 'next/server';
import { getCurrentUserId, isAuthenticated } from '@/app/api/_utils/auth';
import { Errors, withErrorHandling } from '@/app/api/_utils/errors';
import { RateLimitPresets, withRateLimit } from '@/app/api/_utils/rateLimit';
import { getConnectedProviderAccountId } from '@/lib/platforms/account-status';
import { isTikTokAppAudited, TIKTOK_PLATFORM_ID } from '@/lib/platforms/tiktok/config';
import { fetchTikTokIdentity, TikTokRequestError } from '@/lib/platforms/tiktok/oauth';
import { fetchTikTokCreatorSummary } from '@/lib/platforms/tiktok/publish';
import { toTikTokPlatformError } from '@/lib/platforms/tiktok/publisher';
import { getValidTikTokAccessToken } from '@/lib/platforms/tiktok/repository';
import { getVaultPublishingAccount } from '@/lib/vault/accounts';
import { VAULT_HELD_TOKEN } from '@/lib/vault/held-token';
import { PlatformHttpError } from '@/lib/scheduler/errors';

/**
 * GET /api/platforms/tiktok/creator-info
 * What the TikTok post screen needs about the connected account: its nickname,
 * the privacy levels it offers, interactions it has turned off, its longest
 * video, and whether TikTok has audited this app (unaudited apps post privately).
 * The account id is read from TikTok with the same token as the creator details,
 * so it is the account those details belong to. It is sent back when scheduling,
 * so a post can't go to an account that was connected after the person saw this one.
 */
export const GET = withRateLimit(
  withErrorHandling(async () => {
    if (!(await isAuthenticated())) return Errors.unauthorized();
    const userId = await getCurrentUserId();
    if (!userId) return Errors.unauthorized();

    const vault = await getVaultPublishingAccount(userId, TIKTOK_PLATFORM_ID);
    let accessToken: string;
    try {
      accessToken = vault ? VAULT_HELD_TOKEN : await getValidTikTokAccessToken(userId);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'TikTok account is not connected';
      return NextResponse.json({ error: 'tiktok_not_connected', message }, { status: 409 });
    }

    try {
      const [identity, creator] = await Promise.all([
        vault ? { id: vault.accountId } : fetchTikTokIdentity(accessToken),
        fetchTikTokCreatorSummary(accessToken, vault?.fetchImpl),
      ]);
      const accountId = identity.id;
      // The stored connection must still be the account the token belongs to.
      const connected = await getConnectedProviderAccountId(userId, TIKTOK_PLATFORM_ID);
      if (connected !== accountId) {
        return NextResponse.json(
          {
            error: 'tiktok_account_changed',
            message: 'Your TikTok connection changed while OmniPost was reading it. Try again.',
          },
          { status: 409 }
        );
      }
      return NextResponse.json(
        { creator, accountId, audited: isTikTokAppAudited() },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    } catch (error) {
      if (error instanceof PlatformHttpError && error.response.status === 401) {
        return NextResponse.json(
          { error: 'tiktok_not_connected', message: error.response.data?.message },
          { status: 409 }
        );
      }
      if (error instanceof TikTokRequestError) {
        if (toTikTokPlatformError(error).response.status === 401) {
          return NextResponse.json(
            { error: 'tiktok_not_connected', message: 'Reconnect TikTok in Settings.' },
            { status: 409 }
          );
        }
        // TikTok refuses creator info when the account can't post right now,
        // for example after too many posts in a day.
        return NextResponse.json(
          {
            error: 'tiktok_cannot_post_now',
            message:
              'TikTok says this account can’t post right now. Try again later, or post from the TikTok app.',
          },
          { status: 409 }
        );
      }
      throw error;
    }
  }),
  '/api/platforms/tiktok/creator-info',
  RateLimitPresets.GENERAL,
  'GENERAL'
);
