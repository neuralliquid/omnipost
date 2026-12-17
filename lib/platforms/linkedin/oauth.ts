import { z } from 'zod';
import { randomOAuthState } from '@/lib/platforms/x/crypto';

export const LINKEDIN_PLATFORM_ID = 'linkedin';
/** Sign In with OpenID Connect plus Share on LinkedIn: post as the member who connects. */
export const LINKEDIN_OAUTH_SCOPES = ['openid', 'profile', 'w_member_social'] as const;
export const LINKEDIN_OAUTH_FLOW_COOKIE = 'omnipost-linkedin-oauth-flow';
export const LINKEDIN_OAUTH_FLOW_MAX_AGE_SECONDS = 10 * 60;
export const LINKEDIN_CALLBACK_PATH = '/api/platforms/linkedin/callback';
const LINKEDIN_REQUEST_TIMEOUT_MS = 15_000;

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().int().positive(),
  scope: z.string().optional(),
  token_type: z.string().optional(),
  refresh_token: z.string().min(1).optional(),
  refresh_token_expires_in: z.number().int().positive().optional(),
});

const userInfoSchema = z.object({
  sub: z.string().min(1),
  name: z.string().optional(),
  given_name: z.string().optional(),
  family_name: z.string().optional(),
});

export type LinkedInTokenResponse = z.infer<typeof tokenResponseSchema>;
export interface LinkedInIdentity {
  id: string;
  name: string;
}

export class LinkedInRequestError extends Error {
  constructor(
    readonly status: number,
    readonly oauthError?: string,
    readonly providerMessage?: string
  ) {
    super(`LinkedIn request failed with status ${status}`);
    this.name = 'LinkedInRequestError';
  }
}

function environmentValue(name: string): string | undefined {
  return (process.env[name] ?? process.env[`CUSTOMCONNSTR_${name}`])?.trim() || undefined;
}

export function getLinkedInOAuthConfig() {
  const clientId = environmentValue('LINKEDIN_CLIENT_ID');
  const clientSecret = environmentValue('LINKEDIN_CLIENT_SECRET');
  if (!clientId) throw new Error('LINKEDIN_CLIENT_ID is not configured');
  if (!clientSecret) throw new Error('LINKEDIN_CLIENT_SECRET is not configured');

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  const redirectUri =
    process.env.LINKEDIN_OAUTH_REDIRECT_URI?.trim() ||
    (siteUrl ? `${siteUrl.replace(/\/$/, '')}${LINKEDIN_CALLBACK_PATH}` : '');
  if (!redirectUri) {
    throw new Error('LINKEDIN_OAUTH_REDIRECT_URI or NEXT_PUBLIC_SITE_URL is not configured');
  }
  const parsedRedirectUri = new URL(redirectUri);
  if (parsedRedirectUri.pathname !== LINKEDIN_CALLBACK_PATH) {
    throw new Error(`LINKEDIN_OAUTH_REDIRECT_URI must target ${LINKEDIN_CALLBACK_PATH}`);
  }
  if (process.env.NODE_ENV === 'production' && parsedRedirectUri.protocol !== 'https:') {
    throw new Error('LINKEDIN_OAUTH_REDIRECT_URI must use HTTPS in production');
  }

  return {
    clientId,
    clientSecret,
    redirectUri: parsedRedirectUri.toString(),
    authorizeUrl: 'https://www.linkedin.com/oauth/v2/authorization',
    tokenUrl: 'https://www.linkedin.com/oauth/v2/accessToken',
    revokeUrl: 'https://www.linkedin.com/oauth/v2/revoke',
    userInfoUrl: 'https://api.linkedin.com/v2/userinfo',
  };
}

export function isLinkedInOAuthClientConfigured(): boolean {
  try {
    getLinkedInOAuthConfig();
    return true;
  } catch {
    return false;
  }
}

export function createLinkedInAuthorizationRequest(): { authorizationUrl: string; state: string } {
  const config = getLinkedInOAuthConfig();
  const state = randomOAuthState();
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    scope: LINKEDIN_OAUTH_SCOPES.join(' '),
    state,
  });
  return { authorizationUrl: `${config.authorizeUrl}?${params.toString()}`, state };
}

export async function withLinkedInTimeout<T>(
  operation: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), LINKEDIN_REQUEST_TIMEOUT_MS);
  try {
    return await operation(controller.signal);
  } finally {
    clearTimeout(timeout);
  }
}

async function postForm(url: string, body: URLSearchParams, signal: AbortSignal) {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    cache: 'no-store',
    signal,
  });
}

export async function exchangeLinkedInAuthorizationCode(
  code: string
): Promise<LinkedInTokenResponse> {
  const config = getLinkedInOAuthConfig();
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: config.redirectUri,
    client_id: config.clientId,
    client_secret: config.clientSecret,
  });
  return withLinkedInTimeout(async signal => {
    const response = await postForm(config.tokenUrl, body, signal);
    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as { error?: unknown } | null;
      throw new LinkedInRequestError(
        response.status,
        typeof payload?.error === 'string' ? payload.error : undefined
      );
    }
    return tokenResponseSchema.parse(await response.json());
  });
}

export async function fetchLinkedInIdentity(accessToken: string): Promise<LinkedInIdentity> {
  return withLinkedInTimeout(async signal => {
    const response = await fetch(getLinkedInOAuthConfig().userInfoUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store',
      signal,
    });
    if (!response.ok) {
      throw new LinkedInRequestError(response.status);
    }
    const info = userInfoSchema.parse(await response.json());
    const name =
      info.name ||
      [info.given_name, info.family_name].filter(Boolean).join(' ') ||
      'LinkedIn member';
    return { id: info.sub, name };
  });
}

export async function revokeLinkedInToken(token: string): Promise<void> {
  const config = getLinkedInOAuthConfig();
  const body = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    token,
  });
  await withLinkedInTimeout(async signal => {
    const response = await postForm(config.revokeUrl, body, signal);
    if (!response.ok) throw new LinkedInRequestError(response.status);
  });
}
