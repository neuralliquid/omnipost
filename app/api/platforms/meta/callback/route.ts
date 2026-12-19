import { z } from 'zod';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { withErrorHandling } from '@/app/api/_utils/errors';
import { RateLimitPresets, withRateLimit } from '@/app/api/_utils/rateLimit';
import { safeEqual } from '@/lib/platforms/x/crypto';
import { openMetaOAuthFlow } from '@/lib/platforms/meta/flow';
import {
  exchangeMetaAuthorizationCode,
  exchangeMetaLongLivedToken,
  fetchMetaGrantedPermissions,
  fetchMetaPages,
  getMetaOAuthConfig,
  META_CALLBACK_PATH,
  META_OAUTH_FLOW_COOKIE,
} from '@/lib/platforms/meta/oauth';
import { chooseMetaPage, saveMetaAccounts } from '@/lib/platforms/meta/repository';

const callbackSchema = z.object({
  code: z.string().min(1),
  state: z.string().min(32).max(500),
});

/** Permissions without which the Page cannot be published to. */
const REQUIRED_PAGE_PERMISSIONS = ['pages_show_list', 'pages_manage_posts'];
/** Permissions without which the linked Instagram account cannot be published to. */
const REQUIRED_INSTAGRAM_PERMISSIONS = ['instagram_basic', 'instagram_content_publish'];

type MetaConnectionOutcome =
  | 'connected'
  | 'denied'
  | 'no_page'
  | 'permissions'
  | 'invalid'
  | 'error';

function settingsRedirect(outcome: MetaConnectionOutcome) {
  const publicOrigin = new URL(getMetaOAuthConfig().redirectUri).origin;
  const url = new URL('/settings/platforms', publicOrigin);
  url.searchParams.set('metaConnection', outcome);
  return NextResponse.redirect(url);
}

function clearFlowCookie(response: NextResponse): NextResponse {
  response.cookies.set(META_OAUTH_FLOW_COOKIE, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 0,
    path: META_CALLBACK_PATH,
  });
  return response;
}

export const GET = withRateLimit(
  withErrorHandling(async (request: Request) => {
    const url = new URL(request.url);
    const cookie = (await cookies()).get(META_OAUTH_FLOW_COOKIE)?.value;
    const flow = cookie ? openMetaOAuthFlow(cookie) : null;
    const returnedState = url.searchParams.get('state');
    const stateIsValid = Boolean(
      flow &&
      returnedState &&
      returnedState.length >= 32 &&
      returnedState.length <= 500 &&
      safeEqual(flow.state, returnedState)
    );

    if (url.searchParams.has('error')) {
      // Meta also returns an error when the app's login setup is wrong, so only a
      // user's own refusal counts as cancelled.
      const userDenied = url.searchParams.get('error_reason') === 'user_denied';
      if (!userDenied) {
        console.warn('[Meta OAuth] Login dialog returned an error', {
          error: url.searchParams.get('error')?.slice(0, 100),
          errorCode: url.searchParams.get('error_code')?.slice(0, 20),
        });
      }
      return clearFlowCookie(
        settingsRedirect(!stateIsValid ? 'invalid' : userDenied ? 'denied' : 'error')
      );
    }

    const parsed = callbackSchema.safeParse({
      code: url.searchParams.get('code'),
      state: returnedState,
    });
    if (!parsed.success || !flow || !stateIsValid) {
      console.warn('[Meta OAuth] Callback state could not be verified', {
        hasFlow: Boolean(flow),
        hasCode: url.searchParams.has('code'),
      });
      return clearFlowCookie(settingsRedirect('invalid'));
    }

    try {
      const shortLived = await exchangeMetaAuthorizationCode(parsed.data.code);
      const longLived = await exchangeMetaLongLivedToken(shortLived.access_token);
      const granted = await fetchMetaGrantedPermissions(longLived.access_token);
      const missing = REQUIRED_PAGE_PERMISSIONS.filter(permission => !granted.includes(permission));
      if (missing.length > 0) {
        console.warn('[Meta OAuth] Page publishing permissions were not granted', { missing });
        return clearFlowCookie(settingsRedirect('permissions'));
      }

      const page = chooseMetaPage(await fetchMetaPages(longLived.access_token));
      if (!page) return clearFlowCookie(settingsRedirect('no_page'));

      const canPublishToInstagram = REQUIRED_INSTAGRAM_PERMISSIONS.every(permission =>
        granted.includes(permission)
      );
      await saveMetaAccounts(
        flow.userId,
        page,
        canPublishToInstagram ? page.instagramAccount : null,
        granted
      );
      return clearFlowCookie(settingsRedirect('connected'));
    } catch (error) {
      // The user token is not stored, and revoking it would also end any Page token
      // already saved from an earlier connection, so a failed callback leaves it to expire.
      console.error('[Meta OAuth] Callback failed', {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      return clearFlowCookie(settingsRedirect('error'));
    }
  }),
  '/api/platforms/meta/callback',
  RateLimitPresets.OAUTH_CALLBACK,
  'OAUTH_CALLBACK'
);
