import { NextResponse } from 'next/server';
import { getCurrentUserId, isAuthenticated } from '@/app/api/_utils/auth';
import { Errors, withErrorHandling } from '@/app/api/_utils/errors';
import { RateLimitPresets, withRateLimit } from '@/app/api/_utils/rateLimit';
import { connectRestartUrl } from '@/lib/platforms/connect-host';
import { sealLinkedInOAuthFlow } from '@/lib/platforms/linkedin/flow';
import {
  createLinkedInAuthorizationRequest,
  LINKEDIN_OAUTH_FLOW_MAX_AGE_SECONDS,
} from '@/lib/platforms/linkedin/oauth';
import {
  getLinkedInPageOAuthConfig,
  isLinkedInPagesEnabled,
  LINKEDIN_PAGE_CALLBACK_PATH,
  LINKEDIN_PAGE_FLOW_PURPOSE,
  LINKEDIN_PAGE_OAUTH_FLOW_COOKIE,
  LINKEDIN_PAGE_OAUTH_SCOPES,
} from '@/lib/platforms/linkedin/pages';
import { getLinkedInPageConnectionBaseline } from '@/lib/platforms/linkedin/page-repository';

export const POST = withRateLimit(
  withErrorHandling(async (incoming: Request) => {
    if (!(await isAuthenticated())) return Errors.unauthorized();
    const userId = await getCurrentUserId();
    if (!userId) return Errors.unauthorized();
    if (!isLinkedInPagesEnabled()) {
      return Errors.badRequest('Posting to LinkedIn Pages is not available yet');
    }

    const config = getLinkedInPageOAuthConfig();
    const restartUrl = connectRestartUrl(incoming, config.redirectUri, 'linkedinPageConnection');
    if (restartUrl) return NextResponse.json({ authorizationUrl: null, restartUrl });

    const baseline = await getLinkedInPageConnectionBaseline(userId);
    const request = createLinkedInAuthorizationRequest(config, LINKEDIN_PAGE_OAUTH_SCOPES);
    const response = NextResponse.json({ authorizationUrl: request.authorizationUrl });
    response.cookies.set(
      LINKEDIN_PAGE_OAUTH_FLOW_COOKIE,
      sealLinkedInOAuthFlow(
        {
          state: request.state,
          userId,
          expiresAt: Date.now() + LINKEDIN_OAUTH_FLOW_MAX_AGE_SECONDS * 1000,
          baseline,
        },
        LINKEDIN_PAGE_FLOW_PURPOSE
      ),
      {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: LINKEDIN_OAUTH_FLOW_MAX_AGE_SECONDS,
        path: LINKEDIN_PAGE_CALLBACK_PATH,
      }
    );
    return response;
  }),
  '/api/platforms/linkedin-page/connect',
  RateLimitPresets.AUTH,
  'AUTH'
);
