import { NextResponse } from 'next/server';
import { getCurrentUserId, isAuthenticated } from '@/app/api/_utils/auth';
import { Errors, withErrorHandling } from '@/app/api/_utils/errors';
import { RateLimitPresets, withRateLimit } from '@/app/api/_utils/rateLimit';
import { isTikTokAppAudited } from '@/lib/platforms/tiktok/config';
import { TikTokRequestError } from '@/lib/platforms/tiktok/oauth';
import { fetchTikTokCreatorSummary } from '@/lib/platforms/tiktok/publish';
import { getValidTikTokAccessToken } from '@/lib/platforms/tiktok/repository';

/**
 * GET /api/platforms/tiktok/creator-info
 * What the TikTok post screen needs about the connected account: its nickname,
 * the privacy levels it offers, interactions it has turned off, its longest
 * video, and whether TikTok has audited this app (unaudited apps post privately).
 */
export const GET = withRateLimit(
  withErrorHandling(async () => {
    if (!(await isAuthenticated())) return Errors.unauthorized();
    const userId = await getCurrentUserId();
    if (!userId) return Errors.unauthorized();

    let accessToken: string;
    try {
      accessToken = await getValidTikTokAccessToken(userId);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'TikTok account is not connected';
      return NextResponse.json({ error: 'tiktok_not_connected', message }, { status: 409 });
    }

    try {
      const creator = await fetchTikTokCreatorSummary(accessToken);
      return NextResponse.json(
        { creator, audited: isTikTokAppAudited() },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    } catch (error) {
      if (error instanceof TikTokRequestError) {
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
