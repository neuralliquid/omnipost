import { z } from 'zod';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { withErrorHandling } from '@/app/api/_utils/errors';
import { RateLimitPresets, withRateLimit } from '@/app/api/_utils/rateLimit';
import { safeEqual } from '@/lib/platforms/x/crypto';
import { openTikTokOAuthFlow } from '@/lib/platforms/tiktok/flow';
import {
  exchangeTikTokAuthorizationCode,
  fetchTikTokIdentity,
  getTikTokOAuthConfig,
  revokeTikTokToken,
  TIKTOK_CALLBACK_PATH,
  TIKTOK_OAUTH_FLOW_COOKIE,
  type TikTokTokenResponse,
} from '@/lib/platforms/tiktok/oauth';
import { saveTikTokAccount } from '@/lib/platforms/tiktok/repository';

const callbackSchema = z.object({
  code: z.string().min(1),
  state: z.string().min(32).max(500),
});

function settingsRedirect(outcome: 'connected' | 'error') {
  const publicOrigin = new URL(getTikTokOAuthConfig().redirectUri).origin;
  const url = new URL('/settings/platforms', publicOrigin);
  url.searchParams.set('tiktokConnection', outcome);
  return NextResponse.redirect(url);
}

function clearFlowCookie(response: NextResponse): NextResponse {
  response.cookies.set(TIKTOK_OAUTH_FLOW_COOKIE, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 0,
    path: TIKTOK_CALLBACK_PATH,
  });
  return response;
}

export const GET = withRateLimit(
  withErrorHandling(async (request: Request) => {
    const url = new URL(request.url);
    const cookie = (await cookies()).get(TIKTOK_OAUTH_FLOW_COOKIE)?.value;
    const flow = cookie ? openTikTokOAuthFlow(cookie) : null;
    const returnedState = url.searchParams.get('state');
    const stateIsValid = Boolean(
      flow &&
      returnedState &&
      returnedState.length >= 32 &&
      returnedState.length <= 500 &&
      safeEqual(flow.state, returnedState)
    );

    if (url.searchParams.has('error')) {
      return clearFlowCookie(settingsRedirect('error'));
    }

    const parsed = callbackSchema.safeParse({
      code: url.searchParams.get('code'),
      state: returnedState,
    });
    if (!parsed.success || !flow || !stateIsValid) {
      return clearFlowCookie(settingsRedirect('error'));
    }

    let issuedTokens: TikTokTokenResponse | null = null;
    try {
      issuedTokens = await exchangeTikTokAuthorizationCode(parsed.data.code);
      const identity = await fetchTikTokIdentity(issuedTokens.access_token);
      await saveTikTokAccount(flow.userId, identity, issuedTokens);
      issuedTokens = null;
      return clearFlowCookie(settingsRedirect('connected'));
    } catch (error) {
      if (issuedTokens) {
        try {
          await revokeTikTokToken(issuedTokens.access_token);
        } catch (cleanupError) {
          console.error('[TikTok OAuth] Callback token cleanup failed', {
            error: cleanupError instanceof Error ? cleanupError.message : 'Unknown error',
          });
        }
      }
      console.error('[TikTok OAuth] Callback failed', {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      return clearFlowCookie(settingsRedirect('error'));
    }
  }),
  '/api/platforms/tiktok/callback',
  RateLimitPresets.OAUTH_CALLBACK,
  'OAUTH_CALLBACK'
);
