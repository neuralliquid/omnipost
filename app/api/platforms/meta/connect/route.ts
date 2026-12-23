import { NextResponse } from 'next/server';
import { getCurrentUserId, isAuthenticated } from '@/app/api/_utils/auth';
import { Errors, withErrorHandling } from '@/app/api/_utils/errors';
import { RateLimitPresets, withRateLimit } from '@/app/api/_utils/rateLimit';
import { connectRestartUrl } from '@/lib/platforms/connect-host';
import { sealMetaOAuthFlow } from '@/lib/platforms/meta/flow';
import {
  createMetaAuthorizationRequest,
  getMetaOAuthConfig,
  META_CALLBACK_PATH,
  META_OAUTH_FLOW_COOKIE,
  META_OAUTH_FLOW_MAX_AGE_SECONDS,
} from '@/lib/platforms/meta/oauth';
import { startVaultConnect } from '@/lib/vault/connect';

/** Starts Facebook Login and binds its state to the signed-in user in a sealed cookie. */
async function startAuthorization(
  incoming: Request,
  respond: (authorizationUrl: string) => NextResponse,
  restart: (restartUrl: string) => NextResponse
): Promise<Response> {
  if (!(await isAuthenticated())) return Errors.unauthorized();
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const viaVault = await startVaultConnect(incoming, 'meta', userId);
  if (viaVault) {
    if ('restartUrl' in viaVault) return restart(viaVault.restartUrl);
    const vaultResponse = respond(viaVault.authorizationUrl);
    viaVault.setCookie(vaultResponse);
    return vaultResponse;
  }

  const restartUrl = connectRestartUrl(
    incoming,
    getMetaOAuthConfig().redirectUri,
    'metaConnection'
  );
  if (restartUrl) return restart(restartUrl);

  const request = createMetaAuthorizationRequest();
  const response = respond(request.authorizationUrl);
  response.cookies.set(
    META_OAUTH_FLOW_COOKIE,
    sealMetaOAuthFlow({
      state: request.state,
      userId,
      expiresAt: Date.now() + META_OAUTH_FLOW_MAX_AGE_SECONDS * 1000,
    }),
    {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: META_OAUTH_FLOW_MAX_AGE_SECONDS,
      path: META_CALLBACK_PATH,
    }
  );
  return response;
}

/** Redirects the browser to Facebook Login. */
export const GET = withRateLimit(
  withErrorHandling(async (incoming: Request) =>
    startAuthorization(
      incoming,
      authorizationUrl => NextResponse.redirect(authorizationUrl),
      restartUrl => NextResponse.redirect(restartUrl)
    )
  ),
  '/api/platforms/meta/connect',
  RateLimitPresets.AUTH,
  'AUTH'
);

/** Returns the Facebook Login URL as JSON, as the settings page does for X and LinkedIn. */
export const POST = withRateLimit(
  withErrorHandling(async (incoming: Request) =>
    startAuthorization(
      incoming,
      authorizationUrl => NextResponse.json({ authorizationUrl }),
      restartUrl => NextResponse.json({ authorizationUrl: null, restartUrl })
    )
  ),
  '/api/platforms/meta/connect',
  RateLimitPresets.AUTH,
  'AUTH'
);
