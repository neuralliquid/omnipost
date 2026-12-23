import { withErrorHandling } from '@/app/api/_utils/errors';
import { RateLimitPresets, withRateLimit } from '@/app/api/_utils/rateLimit';
import { createOAuthCallback } from '@/lib/platforms/oauth-callback';
import { openLinkedInOAuthFlow } from '@/lib/platforms/linkedin/flow';
import {
  exchangeLinkedInAuthorizationCode,
  fetchLinkedInIdentity,
  getLinkedInOAuthConfig,
  LINKEDIN_CALLBACK_PATH,
  LINKEDIN_OAUTH_FLOW_COOKIE,
  revokeLinkedInToken,
  LinkedInRequestError,
} from '@/lib/platforms/linkedin/oauth';
import { saveLinkedInAccount } from '@/lib/platforms/linkedin/repository';
import { withVaultCallback } from '@/lib/vault/connect';

export const GET = withRateLimit(
  withErrorHandling(
    withVaultCallback(
      'linkedin',
      createOAuthCallback({
        label: 'LinkedIn',
        key: 'linkedin',
        redirectUri: () => getLinkedInOAuthConfig().redirectUri,
        cookieName: LINKEDIN_OAUTH_FLOW_COOKIE,
        cookiePath: LINKEDIN_CALLBACK_PATH,
        isProviderError: error => error instanceof LinkedInRequestError,
        openFlow: openLinkedInOAuthFlow,
        deniedErrors: ['user_cancelled_login', 'user_cancelled_authorize'],
        connectedOutcome: 'success',
        connect: async (flow, code, { step, onFailure }) => {
          const tokens = await exchangeLinkedInAuthorizationCode(code);
          onFailure(() => revokeLinkedInToken(tokens.access_token));
          step('profile');
          const identity = await fetchLinkedInIdentity(tokens.access_token);
          step('save');
          await saveLinkedInAccount(flow.userId, identity, tokens, flow.baseline);
        },
      })
    )
  ),
  '/api/platforms/linkedin/callback',
  RateLimitPresets.OAUTH_CALLBACK,
  'OAUTH_CALLBACK'
);
