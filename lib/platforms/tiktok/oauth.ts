import { z } from 'zod';
import { randomOAuthState } from '@/lib/platforms/x/crypto';
import { getTikTokAppCredentials, TIKTOK_PLATFORM_ID } from './config';

export { TIKTOK_PLATFORM_ID };
/** Read the creator's basic profile and publish posts directly to their account. */
export const TIKTOK_OAUTH_SCOPES = ['user.info.basic', 'video.publish'] as const;
export const TIKTOK_OAUTH_FLOW_COOKIE = 'omnipost-tiktok-oauth-flow';
export const TIKTOK_OAUTH_FLOW_MAX_AGE_SECONDS = 10 * 60;
export const TIKTOK_CALLBACK_PATH = '/api/platforms/tiktok/callback';
export const TIKTOK_REQUEST_TIMEOUT_MS = 15_000;

const TIKTOK_AUTHORIZE_URL = 'https://www.tiktok.com/v2/auth/authorize/';
export const TIKTOK_API_BASE_URL = 'https://open.tiktokapis.com';

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().int().positive(),
  refresh_token: z.string().min(1),
  refresh_expires_in: z.number().int().positive().optional(),
  open_id: z.string().min(1),
  scope: z.string().optional(),
  token_type: z.string().optional(),
});

const userInfoSchema = z.object({
  data: z.object({
    user: z.object({
      open_id: z.string().min(1),
      display_name: z.string().optional(),
    }),
  }),
});

export type TikTokTokenResponse = z.infer<typeof tokenResponseSchema>;
export interface TikTokIdentity {
  id: string;
  name: string;
}

/**
 * A refused or failed TikTok request. `code` is TikTok's error code (an OAuth
 * error such as invalid_grant, or an API code such as access_token_invalid).
 */
export class TikTokRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code?: string,
    readonly providerMessage?: string,
    readonly logId?: string
  ) {
    super(
      providerMessage
        ? `TikTok request failed with status ${status}: ${providerMessage}`
        : `TikTok request failed with status ${status}`
    );
    this.name = 'TikTokRequestError';
  }
}

/** A refresh that TikTok refused for good: the creator has to connect again. */
export function isDefinitiveTikTokAuthorizationError(error: unknown): boolean {
  return (
    error instanceof TikTokRequestError &&
    (error.code === 'invalid_grant' ||
      error.code === 'access_token_invalid' ||
      error.code === 'invalid_token')
  );
}

export function getTikTokOAuthConfig() {
  const credentials = getTikTokAppCredentials();
  if (!credentials) {
    throw new Error('TIKTOK_CLIENT_KEY and TIKTOK_CLIENT_SECRET are not configured');
  }

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  const redirectUri =
    process.env.TIKTOK_OAUTH_REDIRECT_URI?.trim() ||
    (siteUrl ? `${siteUrl.replace(/\/$/, '')}${TIKTOK_CALLBACK_PATH}` : '');
  if (!redirectUri) {
    throw new Error('TIKTOK_OAUTH_REDIRECT_URI or NEXT_PUBLIC_SITE_URL is not configured');
  }
  const parsedRedirectUri = new URL(redirectUri);
  if (parsedRedirectUri.pathname !== TIKTOK_CALLBACK_PATH) {
    throw new Error(`TIKTOK_OAUTH_REDIRECT_URI must target ${TIKTOK_CALLBACK_PATH}`);
  }
  if (process.env.NODE_ENV === 'production' && parsedRedirectUri.protocol !== 'https:') {
    throw new Error('TIKTOK_OAUTH_REDIRECT_URI must use HTTPS in production');
  }

  return {
    clientKey: credentials.clientKey,
    clientSecret: credentials.clientSecret,
    redirectUri: parsedRedirectUri.toString(),
    authorizeUrl: TIKTOK_AUTHORIZE_URL,
    tokenUrl: `${TIKTOK_API_BASE_URL}/v2/oauth/token/`,
    revokeUrl: `${TIKTOK_API_BASE_URL}/v2/oauth/revoke/`,
    userInfoUrl: `${TIKTOK_API_BASE_URL}/v2/user/info/?fields=open_id,display_name`,
  };
}

export function isTikTokOAuthClientConfigured(): boolean {
  try {
    getTikTokOAuthConfig();
    return true;
  } catch {
    return false;
  }
}

/** Web apps use the state value; TikTok uses PKCE only for desktop and mobile apps. */
export function createTikTokAuthorizationRequest(): { authorizationUrl: string; state: string } {
  const config = getTikTokOAuthConfig();
  const state = randomOAuthState();
  const params = new URLSearchParams({
    client_key: config.clientKey,
    response_type: 'code',
    scope: TIKTOK_OAUTH_SCOPES.join(','),
    redirect_uri: config.redirectUri,
    state,
  });
  return { authorizationUrl: `${config.authorizeUrl}?${params.toString()}`, state };
}

export async function withTikTokTimeout<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number = TIKTOK_REQUEST_TIMEOUT_MS
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await operation(controller.signal);
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error(`TikTok request timed out after ${timeoutMs}ms`);
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

/** Reads a response body as JSON, or null when it is empty or not JSON. */
export async function readTikTokJson(response: Response): Promise<{ raw: string; body: unknown }> {
  const raw = await response.text().catch(() => '');
  if (!raw) return { raw, body: null };
  try {
    return { raw, body: JSON.parse(raw) as unknown };
  } catch {
    return { raw, body: null };
  }
}

const oauthErrorSchema = z.object({
  error: z.string().min(1),
  error_description: z.string().optional(),
  log_id: z.string().optional(),
});

/**
 * TikTok's OAuth endpoints can answer an error with HTTP 200 and an `error`
 * field, so the body is checked as well as the status.
 */
function oauthErrorFrom(status: number, body: unknown): TikTokRequestError | null {
  const parsed = oauthErrorSchema.safeParse(body);
  const ok = status >= 200 && status < 300;
  if (parsed.success) {
    return new TikTokRequestError(
      ok ? 400 : status,
      parsed.data.error,
      parsed.data.error_description?.slice(0, 300),
      parsed.data.log_id
    );
  }
  return ok ? null : new TikTokRequestError(status);
}

async function postForm(url: string, body: URLSearchParams, signal: AbortSignal) {
  return fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Cache-Control': 'no-cache',
    },
    body,
    cache: 'no-store',
    signal,
  });
}

async function requestTokens(body: URLSearchParams): Promise<TikTokTokenResponse> {
  const config = getTikTokOAuthConfig();
  return withTikTokTimeout(async signal => {
    const response = await postForm(config.tokenUrl, body, signal);
    const { body: payload } = await readTikTokJson(response);
    const error = oauthErrorFrom(response.status, payload);
    if (error) throw error;
    return tokenResponseSchema.parse(payload);
  });
}

export async function exchangeTikTokAuthorizationCode(code: string): Promise<TikTokTokenResponse> {
  const config = getTikTokOAuthConfig();
  return requestTokens(
    new URLSearchParams({
      client_key: config.clientKey,
      client_secret: config.clientSecret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: config.redirectUri,
    })
  );
}

export async function refreshTikTokAccessToken(refreshToken: string): Promise<TikTokTokenResponse> {
  const config = getTikTokOAuthConfig();
  return requestTokens(
    new URLSearchParams({
      client_key: config.clientKey,
      client_secret: config.clientSecret,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    })
  );
}

/** Ends the creator's authorization of this app at TikTok. */
export async function revokeTikTokToken(accessToken: string): Promise<void> {
  const config = getTikTokOAuthConfig();
  const body = new URLSearchParams({
    client_key: config.clientKey,
    client_secret: config.clientSecret,
    token: accessToken,
  });
  await withTikTokTimeout(async signal => {
    const response = await postForm(config.revokeUrl, body, signal);
    const { body: payload } = await readTikTokJson(response);
    const error = oauthErrorFrom(response.status, payload);
    if (error) throw error;
  });
}

export async function fetchTikTokIdentity(accessToken: string): Promise<TikTokIdentity> {
  return withTikTokTimeout(async signal => {
    const response = await fetch(getTikTokOAuthConfig().userInfoUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store',
      signal,
    });
    const { body } = await readTikTokJson(response);
    const apiError = tikTokApiErrorFrom(response.status, body);
    if (apiError) throw apiError;
    const info = userInfoSchema.parse(body);
    return {
      id: info.data.user.open_id,
      name: info.data.user.display_name?.trim() || 'TikTok creator',
    };
  });
}

const apiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string().optional(),
    log_id: z.string().optional(),
  }),
});

const API_ERROR_STATUS: Record<string, number> = {
  access_token_invalid: 401,
  scope_not_authorized: 403,
  scope_permission_missed: 403,
  rate_limit_exceeded: 429,
  spam_risk_too_many_posts: 429,
  spam_risk_user_banned_from_posting: 403,
  internal_error: 500,
};

/**
 * TikTok API responses carry `{ error: { code, message, log_id } }`, where the
 * code `ok` means success.
 */
export function tikTokApiErrorFrom(status: number, body: unknown): TikTokRequestError | null {
  const parsed = apiErrorSchema.safeParse(body);
  const ok = status >= 200 && status < 300;
  if (parsed.success && parsed.data.error.code !== 'ok') {
    const { code, message, log_id: logId } = parsed.data.error;
    const mappedStatus = ok ? (API_ERROR_STATUS[code] ?? 400) : status;
    return new TikTokRequestError(mappedStatus, code, message?.slice(0, 300) || undefined, logId);
  }
  if (!ok) return new TikTokRequestError(status);
  return null;
}
