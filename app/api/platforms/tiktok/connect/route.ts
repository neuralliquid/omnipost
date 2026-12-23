import { NextResponse } from 'next/server';
import { getCurrentUserId, isAuthenticated } from '@/app/api/_utils/auth';
import { Errors, withErrorHandling } from '@/app/api/_utils/errors';
import { RateLimitPresets, withRateLimit } from '@/app/api/_utils/rateLimit';
import { connectRestartUrl } from '@/lib/platforms/connect-host';
import { sealTikTokOAuthFlow } from '@/lib/platforms/tiktok/flow';
import {
  createTikTokAuthorizationRequest,
  getTikTokOAuthConfig,
  TIKTOK_CALLBACK_PATH,
  TIKTOK_OAUTH_FLOW_COOKIE,
  TIKTOK_OAUTH_FLOW_MAX_AGE_SECONDS,
} from '@/lib/platforms/tiktok/oauth';
import { vaultConnectResponse } from '@/lib/vault/connect';

export const POST = withRateLimit(
  withErrorHandling(async (incoming: Request) => {
    if (!(await isAuthenticated())) return Errors.unauthorized();
    const userId = await getCurrentUserId();
    if (!userId) return Errors.unauthorized();

    const viaVault = await vaultConnectResponse(incoming, 'tiktok', userId);
    if (viaVault) return viaVault;

    const restartUrl = connectRestartUrl(
      incoming,
      getTikTokOAuthConfig().redirectUri,
      'tiktokConnection'
    );
    if (restartUrl) return NextResponse.json({ authorizationUrl: null, restartUrl });

    const request = createTikTokAuthorizationRequest();
    const response = NextResponse.json({ authorizationUrl: request.authorizationUrl });
    response.cookies.set(
      TIKTOK_OAUTH_FLOW_COOKIE,
      sealTikTokOAuthFlow({
        state: request.state,
        userId,
        expiresAt: Date.now() + TIKTOK_OAUTH_FLOW_MAX_AGE_SECONDS * 1000,
      }),
      {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: TIKTOK_OAUTH_FLOW_MAX_AGE_SECONDS,
        path: TIKTOK_CALLBACK_PATH,
      }
    );
    return response;
  }),
  '/api/platforms/tiktok/connect',
  RateLimitPresets.AUTH,
  'AUTH'
);
