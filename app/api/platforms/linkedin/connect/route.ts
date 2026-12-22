import { NextResponse } from 'next/server';
import { getCurrentUserId, isAuthenticated } from '@/app/api/_utils/auth';
import { Errors, withErrorHandling } from '@/app/api/_utils/errors';
import { RateLimitPresets, withRateLimit } from '@/app/api/_utils/rateLimit';
import { connectRestartUrl } from '@/lib/platforms/connect-host';
import { sealLinkedInOAuthFlow } from '@/lib/platforms/linkedin/flow';
import {
  createLinkedInAuthorizationRequest,
  getLinkedInOAuthConfig,
  LINKEDIN_CALLBACK_PATH,
  LINKEDIN_OAUTH_FLOW_COOKIE,
  LINKEDIN_OAUTH_FLOW_MAX_AGE_SECONDS,
} from '@/lib/platforms/linkedin/oauth';
import { getLinkedInConnectionBaseline } from '@/lib/platforms/linkedin/repository';
import { vaultConnectResponse } from '@/lib/vault/connect';

export const POST = withRateLimit(
  withErrorHandling(async (incoming: Request) => {
    if (!(await isAuthenticated())) return Errors.unauthorized();
    const userId = await getCurrentUserId();
    if (!userId) return Errors.unauthorized();

    const viaVault = await vaultConnectResponse(incoming, 'linkedin', userId);
    if (viaVault) return viaVault;

    const restartUrl = connectRestartUrl(
      incoming,
      getLinkedInOAuthConfig().redirectUri,
      'linkedinConnection'
    );
    if (restartUrl) return NextResponse.json({ authorizationUrl: null, restartUrl });

    const baseline = await getLinkedInConnectionBaseline(userId);
    const request = createLinkedInAuthorizationRequest();
    const response = NextResponse.json({ authorizationUrl: request.authorizationUrl });
    response.cookies.set(
      LINKEDIN_OAUTH_FLOW_COOKIE,
      sealLinkedInOAuthFlow({
        state: request.state,
        userId,
        expiresAt: Date.now() + LINKEDIN_OAUTH_FLOW_MAX_AGE_SECONDS * 1000,
        baseline,
      }),
      {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: LINKEDIN_OAUTH_FLOW_MAX_AGE_SECONDS,
        path: LINKEDIN_CALLBACK_PATH,
      }
    );
    return response;
  }),
  '/api/platforms/linkedin/connect',
  RateLimitPresets.AUTH,
  'AUTH'
);
