import { withErrorHandling } from '@/app/api/_utils/errors';
import { RateLimitPresets, withRateLimit } from '@/app/api/_utils/rateLimit';
import { createOAuthCallback } from '@/lib/platforms/oauth-callback';
import { openXOAuthFlow } from '@/lib/platforms/x/flow';
import {
  exchangeAuthorizationCode,
  fetchXIdentity,
  getXOAuthConfig,
  revokeXToken,
  X_OAUTH_FLOW_COOKIE,
  XOAuthTokenRequestError,
} from '@/lib/platforms/x/oauth';
import { saveXAccount } from '@/lib/platforms/x/repository';
import { withVaultCallback } from '@/lib/vault/connect';

const X_CALLBACK_PATH = '/api/platforms/x/callback';

export const GET = withRateLimit(
  withErrorHandling(
    withVaultCallback(
      'x',
      createOAuthCallback({
        label: 'X',
        key: 'x',
        redirectUri: () => getXOAuthConfig().redirectUri,
        cookieName: X_OAUTH_FLOW_COOKIE,
        cookiePath: X_CALLBACK_PATH,
        isProviderError: error => error instanceof XOAuthTokenRequestError,
        openFlow: openXOAuthFlow,
        deniedErrors: ['access_denied'],
        connectedOutcome: 'success',
        connect: async (flow, code, { step, onFailure }) => {
          const tokens = await exchangeAuthorizationCode(code, flow.verifier);
          onFailure(() => revokeXToken(tokens.refresh_token ?? tokens.access_token));
          step('profile');
          const identity = await fetchXIdentity(tokens.access_token);
          step('save');
          await saveXAccount(flow.userId, identity, tokens);
        },
      })
    )
  ),
  X_CALLBACK_PATH,
  RateLimitPresets.OAUTH_CALLBACK,
  'OAUTH_CALLBACK'
);
