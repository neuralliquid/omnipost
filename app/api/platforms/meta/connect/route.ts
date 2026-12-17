import { NextResponse } from 'next/server';
import { getCurrentUserId, isAuthenticated } from '@/app/api/_utils/auth';
import { Errors, withErrorHandling } from '@/app/api/_utils/errors';
import { RateLimitPresets, withRateLimit } from '@/app/api/_utils/rateLimit';
import { sealMetaOAuthFlow } from '@/lib/platforms/meta/flow';
import {
  createMetaAuthorizationRequest,
  META_CALLBACK_PATH,
  META_OAUTH_FLOW_COOKIE,
  META_OAUTH_FLOW_MAX_AGE_SECONDS,
} from '@/lib/platforms/meta/oauth';

/** Starts Facebook Login and binds its state to the signed-in user in a sealed cookie. */
async function startAuthorization(
  respond: (authorizationUrl: string) => NextResponse
): Promise<Response> {
  if (!(await isAuthenticated())) return Errors.unauthorized();
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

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
  withErrorHandling(async () =>
    startAuthorization(authorizationUrl => NextResponse.redirect(authorizationUrl))
  ),
  '/api/platforms/meta/connect',
  RateLimitPresets.AUTH,
  'AUTH'
);

/** Returns the Facebook Login URL as JSON, as the settings page does for X and LinkedIn. */
export const POST = withRateLimit(
  withErrorHandling(async () =>
    startAuthorization(authorizationUrl => NextResponse.json({ authorizationUrl }))
  ),
  '/api/platforms/meta/connect',
  RateLimitPresets.AUTH,
  'AUTH'
);
