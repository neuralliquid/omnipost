import { withErrorHandling } from '@/app/api/_utils/errors';
import { RateLimitPresets, withRateLimit } from '@/app/api/_utils/rateLimit';
import { createOAuthCallback } from '@/lib/platforms/oauth-callback';
import { openTikTokOAuthFlow } from '@/lib/platforms/tiktok/flow';
import {
  exchangeTikTokAuthorizationCode,
  fetchTikTokIdentity,
  getTikTokOAuthConfig,
  revokeTikTokToken,
  TIKTOK_CALLBACK_PATH,
  TIKTOK_OAUTH_FLOW_COOKIE,
  TikTokRequestError,
} from '@/lib/platforms/tiktok/oauth';
import { saveTikTokAccount } from '@/lib/platforms/tiktok/repository';
import { withVaultCallback } from '@/lib/vault/connect';

export const GET = withRateLimit(
  withErrorHandling(
    withVaultCallback(
      'tiktok',
      createOAuthCallback({
        label: 'TikTok',
        key: 'tiktok',
        redirectUri: () => getTikTokOAuthConfig().redirectUri,
        cookieName: TIKTOK_OAUTH_FLOW_COOKIE,
        cookiePath: TIKTOK_CALLBACK_PATH,
        isProviderError: error => error instanceof TikTokRequestError,
        openFlow: openTikTokOAuthFlow,
        deniedErrors: ['access_denied'],
        connect: async (flow, code, { step, onFailure }) => {
          const tokens = await exchangeTikTokAuthorizationCode(code);
          onFailure(() => revokeTikTokToken(tokens.access_token));
          step('profile');
          const identity = await fetchTikTokIdentity(tokens.access_token);
          step('save');
          await saveTikTokAccount(flow.userId, identity, tokens);
        },
      })
    )
  ),
  '/api/platforms/tiktok/callback',
  RateLimitPresets.OAUTH_CALLBACK,
  'OAUTH_CALLBACK'
);
