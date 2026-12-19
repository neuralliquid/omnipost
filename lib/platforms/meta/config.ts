/**
 * Meta (Facebook Page + Instagram professional account) app configuration.
 *
 * The app ID and secret come from a Meta developer app. Publishing to a Page and to
 * Instagram needs Meta's App Review for the publishing permissions, unless the person
 * signing in has a role on the app (admin, developer or tester) while it is in
 * development mode. META_APP_REVIEW_APPROVED records that review has passed.
 */

function readEnv(name: string): string {
  return (process.env[name] ?? process.env[`CUSTOMCONNSTR_${name}`] ?? '').trim();
}

export const META_PLATFORM_ID = 'facebook';
export const META_INSTAGRAM_PLATFORM_ID = 'instagram';

export function getMetaAppCredentials(): { appId: string; appSecret: string } | null {
  const appId = readEnv('META_APP_ID');
  const appSecret = readEnv('META_APP_SECRET');
  if (!appId || !appSecret) return null;
  return { appId, appSecret };
}

export function isMetaAppConfigured(): boolean {
  return getMetaAppCredentials() !== null;
}

export function isMetaAppReviewApproved(): boolean {
  return readEnv('META_APP_REVIEW_APPROVED').toLowerCase() === 'true';
}

export function metaGraphVersion(): string {
  const configured = readEnv('META_GRAPH_API_VERSION');
  return /^v\d+\.\d+$/.test(configured) ? configured : 'v24.0';
}

/**
 * Facebook Login for Business configuration ID. A Business app that uses Facebook
 * Login for Business signs people in with a configuration (made under Facebook
 * Login for Business > Configurations) instead of a list of scopes. Only digits.
 */
export function metaLoginConfigId(): string | null {
  const configured = readEnv('META_LOGIN_CONFIG_ID');
  return /^\d{5,30}$/.test(configured) ? configured : null;
}
