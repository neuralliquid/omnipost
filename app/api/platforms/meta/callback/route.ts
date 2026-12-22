import { withErrorHandling } from '@/app/api/_utils/errors';
import { RateLimitPresets, withRateLimit } from '@/app/api/_utils/rateLimit';
import { createOAuthCallback } from '@/lib/platforms/oauth-callback';
import { openMetaOAuthFlow } from '@/lib/platforms/meta/flow';
import {
  exchangeMetaAuthorizationCode,
  exchangeMetaLongLivedToken,
  fetchMetaGrantedPermissions,
  fetchMetaPages,
  getMetaOAuthConfig,
  META_CALLBACK_PATH,
  META_OAUTH_FLOW_COOKIE,
  MetaRequestError,
} from '@/lib/platforms/meta/oauth';
import { chooseMetaPage, saveMetaAccounts } from '@/lib/platforms/meta/repository';
import { withVaultCallback } from '@/lib/vault/connect';

/** Permissions without which the Page cannot be published to. */
const REQUIRED_PAGE_PERMISSIONS = ['pages_show_list', 'pages_manage_posts'];
/** Permissions without which the linked Instagram account cannot be published to. */
const REQUIRED_INSTAGRAM_PERMISSIONS = ['instagram_basic', 'instagram_content_publish'];

// The user token is not stored, and revoking it would also end any Page token
// already saved from an earlier connection, so a failed callback leaves it to expire.
export const GET = withRateLimit(
  withErrorHandling(
    withVaultCallback(
      'meta',
      createOAuthCallback({
        label: 'Meta',
        key: 'meta',
        redirectUri: () => getMetaOAuthConfig().redirectUri,
        cookieName: META_OAUTH_FLOW_COOKIE,
        cookiePath: META_CALLBACK_PATH,
        isProviderError: error => error instanceof MetaRequestError,
        openFlow: openMetaOAuthFlow,
        // Meta marks a refusal with error_reason=user_denied, which the shared callback checks.
        deniedErrors: [],
        dialogCodeParam: 'error_code',
        connect: async (flow, code, { step }) => {
          const shortLived = await exchangeMetaAuthorizationCode(code);
          const longLived = await exchangeMetaLongLivedToken(shortLived.access_token);

          step('pages');
          const granted = await fetchMetaGrantedPermissions(longLived.access_token);
          const missing = REQUIRED_PAGE_PERMISSIONS.filter(
            permission => !granted.includes(permission)
          );
          if (missing.length > 0) {
            console.warn('[Meta OAuth] Page publishing permissions were not granted', { missing });
            return 'permissions';
          }

          const page = chooseMetaPage(await fetchMetaPages(longLived.access_token));
          if (!page) return 'no_page';

          const canPublishToInstagram = REQUIRED_INSTAGRAM_PERMISSIONS.every(permission =>
            granted.includes(permission)
          );
          step('save');
          await saveMetaAccounts(
            flow.userId,
            page,
            canPublishToInstagram ? page.instagramAccount : null,
            granted
          );
        },
      })
    )
  ),
  '/api/platforms/meta/callback',
  RateLimitPresets.OAUTH_CALLBACK,
  'OAUTH_CALLBACK'
);
