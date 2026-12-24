import { Errors, withErrorHandling } from '@/app/api/_utils/errors';
import { RateLimitPresets, withRateLimit } from '@/app/api/_utils/rateLimit';
import { createOAuthCallback } from '@/lib/platforms/oauth-callback';
import { openLinkedInOAuthFlow } from '@/lib/platforms/linkedin/flow';
import {
  exchangeLinkedInAuthorizationCode,
  LinkedInRequestError,
  revokeLinkedInToken,
} from '@/lib/platforms/linkedin/oauth';
import {
  canPostAsPage,
  getLinkedInPageOAuthConfig,
  isLinkedInPagesEnabled,
  LINKEDIN_PAGE_CALLBACK_PATH,
  LINKEDIN_PAGE_FLOW_PURPOSE,
  LINKEDIN_PAGE_OAUTH_FLOW_COOKIE,
  listLinkedInPages,
} from '@/lib/platforms/linkedin/pages';
import { saveLinkedInPageLogin } from '@/lib/platforms/linkedin/page-repository';

/** Gives back a login OmniPost won't keep. */
async function discard(accessToken: string): Promise<void> {
  try {
    await revokeLinkedInToken(accessToken, getLinkedInPageOAuthConfig());
  } catch (error) {
    console.warn('[LinkedIn Pages] Could not revoke an unused authorization', {
      error: error instanceof Error ? error.message : 'Unknown error',
    });
  }
}

const oauthCallback = createOAuthCallback({
  label: 'LinkedIn Page',
  key: 'linkedinPage',
  redirectUri: () => getLinkedInPageOAuthConfig().redirectUri,
  cookieName: LINKEDIN_PAGE_OAUTH_FLOW_COOKIE,
  cookiePath: LINKEDIN_PAGE_CALLBACK_PATH,
  isProviderError: error => error instanceof LinkedInRequestError,
  openFlow: sealed => openLinkedInOAuthFlow(sealed, LINKEDIN_PAGE_FLOW_PURPOSE),
  deniedErrors: ['user_cancelled_login', 'user_cancelled_authorize'],
  connect: async (flow, code, { step, onFailure }) => {
    const tokens = await exchangeLinkedInAuthorizationCode(code, getLinkedInPageOAuthConfig());
    onFailure(() => discard(tokens.access_token));
    if (!canPostAsPage(tokens)) {
      await discard(tokens.access_token);
      return 'page_permission';
    }
    step('pages');
    const pages = await listLinkedInPages(tokens.access_token);
    if (pages.length === 0) {
      await discard(tokens.access_token);
      return 'no_linkedin_page';
    }
    step('save');
    return saveLinkedInPageLogin(flow.userId, tokens, pages, flow.baseline);
  },
});

export const GET = withRateLimit(
  withErrorHandling(async (request: Request) =>
    isLinkedInPagesEnabled()
      ? oauthCallback(request)
      : Errors.badRequest('Posting to LinkedIn Pages is not available yet')
  ),
  '/api/platforms/linkedin-page/callback',
  RateLimitPresets.OAUTH_CALLBACK,
  'OAUTH_CALLBACK'
);
