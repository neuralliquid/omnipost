import { NextResponse } from 'next/server';
import { getCurrentUserId, isAuthenticated } from '@/app/api/_utils/auth';
import { Errors, withErrorHandling } from '@/app/api/_utils/errors';
import { RateLimitPresets, withRateLimit } from '@/app/api/_utils/rateLimit';
import { sealXOAuthFlow } from '@/lib/platforms/x/flow';
import {
  createAuthorizationRequest,
  getXOAuthConfig,
  X_OAUTH_FLOW_COOKIE,
  X_OAUTH_FLOW_MAX_AGE_SECONDS,
} from '@/lib/platforms/x/oauth';

function requestHost(request: Request): string {
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const host = forwardedHost || request.headers.get('host') || new URL(request.url).host;
  return host.toLowerCase();
}

export const POST = withRateLimit(
  withErrorHandling(async (incoming: Request) => {
    if (!(await isAuthenticated())) return Errors.unauthorized();
    const userId = await getCurrentUserId();
    if (!userId) return Errors.unauthorized();

    // The flow cookie is host-only, so a flow started on another host (for
    // example the Azure hostname after a custom-domain cutover) could never be
    // read by the callback. Send the browser to the callback's origin first.
    const callbackOrigin = new URL(getXOAuthConfig().redirectUri);
    if (requestHost(incoming) !== callbackOrigin.host.toLowerCase()) {
      const restartUrl = new URL('/settings/platforms', callbackOrigin.origin);
      restartUrl.searchParams.set('xConnection', 'moved');
      return NextResponse.json({ authorizationUrl: null, restartUrl: restartUrl.toString() });
    }

    const request = createAuthorizationRequest();
    const response = NextResponse.json({ authorizationUrl: request.authorizationUrl });
    response.cookies.set(
      X_OAUTH_FLOW_COOKIE,
      sealXOAuthFlow({
        state: request.state,
        verifier: request.verifier,
        userId,
        expiresAt: Date.now() + X_OAUTH_FLOW_MAX_AGE_SECONDS * 1000,
      }),
      {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: X_OAUTH_FLOW_MAX_AGE_SECONDS,
        path: '/api/platforms/x/callback',
      }
    );
    return response;
  }),
  '/api/platforms/x/connect',
  RateLimitPresets.AUTH,
  'AUTH'
);
