import { z } from 'zod';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { withErrorHandling } from '@/app/api/_utils/errors';
import { RateLimitPresets, withRateLimit } from '@/app/api/_utils/rateLimit';
import { safeEqual } from '@/lib/platforms/x/crypto';
import { openLinkedInOAuthFlow } from '@/lib/platforms/linkedin/flow';
import {
  exchangeLinkedInAuthorizationCode,
  fetchLinkedInIdentity,
  getLinkedInOAuthConfig,
  LINKEDIN_CALLBACK_PATH,
  LINKEDIN_OAUTH_FLOW_COOKIE,
  type LinkedInTokenResponse,
  revokeLinkedInToken,
} from '@/lib/platforms/linkedin/oauth';
import { saveLinkedInAccount } from '@/lib/platforms/linkedin/repository';

const callbackSchema = z.object({
  code: z.string().min(1),
  state: z.string().min(32).max(500),
});

function settingsRedirect(outcome: 'success' | 'denied' | 'invalid' | 'failed') {
  const publicOrigin = new URL(getLinkedInOAuthConfig().redirectUri).origin;
  const url = new URL('/settings/platforms', publicOrigin);
  url.searchParams.set('linkedinConnection', outcome);
  return NextResponse.redirect(url);
}

function clearFlowCookie(response: NextResponse): NextResponse {
  response.cookies.set(LINKEDIN_OAUTH_FLOW_COOKIE, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 0,
    path: LINKEDIN_CALLBACK_PATH,
  });
  return response;
}

export const GET = withRateLimit(
  withErrorHandling(async (request: Request) => {
    const url = new URL(request.url);
    const cookie = (await cookies()).get(LINKEDIN_OAUTH_FLOW_COOKIE)?.value;
    const flow = cookie ? openLinkedInOAuthFlow(cookie) : null;
    const returnedState = url.searchParams.get('state');
    const stateIsValid = Boolean(
      flow &&
      returnedState &&
      returnedState.length >= 32 &&
      returnedState.length <= 500 &&
      safeEqual(flow.state, returnedState)
    );

    if (url.searchParams.has('error')) {
      return clearFlowCookie(settingsRedirect(stateIsValid ? 'denied' : 'invalid'));
    }

    const parsed = callbackSchema.safeParse({
      code: url.searchParams.get('code'),
      state: returnedState,
    });
    if (!parsed.success || !flow || !stateIsValid) {
      return clearFlowCookie(settingsRedirect('invalid'));
    }

    let issuedTokens: LinkedInTokenResponse | null = null;
    try {
      issuedTokens = await exchangeLinkedInAuthorizationCode(parsed.data.code);
      const identity = await fetchLinkedInIdentity(issuedTokens.access_token);
      await saveLinkedInAccount(flow.userId, identity, issuedTokens, flow.baseline);
      issuedTokens = null;
      return clearFlowCookie(settingsRedirect('success'));
    } catch (error) {
      if (issuedTokens) {
        try {
          await revokeLinkedInToken(issuedTokens.access_token);
        } catch (cleanupError) {
          console.error('[LinkedIn OAuth] Callback token cleanup failed', {
            error: cleanupError instanceof Error ? cleanupError.message : 'Unknown error',
          });
        }
      }
      console.error('[LinkedIn OAuth] Callback failed', {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      return clearFlowCookie(settingsRedirect('failed'));
    }
  }),
  '/api/platforms/linkedin/callback',
  RateLimitPresets.OAUTH_CALLBACK,
  'OAUTH_CALLBACK'
);
