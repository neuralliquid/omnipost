import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { randomOAuthState } from '@/lib/platforms/x/crypto';
import { VAULT_HELD_TOKEN } from '@/lib/vault/held-token';
import { getMetaAppCredentials, metaGraphVersion, metaLoginConfigId } from './config';

/**
 * Facebook Login for a Page and its linked Instagram professional account.
 * The member signs in with Facebook, picks the Pages the app may use, and the
 * app stores a Page access token that publishes to the Page and to Instagram.
 */
export const META_OAUTH_SCOPES = [
  'pages_show_list',
  'pages_manage_posts',
  'pages_read_engagement',
  'instagram_basic',
  'instagram_content_publish',
  'business_management',
] as const;
export const META_OAUTH_FLOW_COOKIE = 'omnipost-meta-oauth-flow';
export const META_OAUTH_FLOW_MAX_AGE_SECONDS = 10 * 60;
export const META_CALLBACK_PATH = '/api/platforms/meta/callback';
export const META_GRAPH_ORIGIN = 'https://graph.facebook.com';
const META_REQUEST_TIMEOUT_MS = 15_000;

export type MetaFetch = typeof fetch;

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  token_type: z.string().optional(),
  expires_in: z.number().int().positive().optional(),
});

const graphErrorSchema = z.object({
  error: z.object({
    message: z.string().optional(),
    type: z.string().optional(),
    code: z.number().int().optional(),
    error_subcode: z.number().int().optional(),
    is_transient: z.boolean().optional(),
  }),
});

const pagesResponseSchema = z.object({
  data: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string().optional(),
      access_token: z.string().min(1).optional(),
      instagram_business_account: z
        .object({ id: z.string().min(1), username: z.string().optional() })
        .optional(),
    })
  ),
});

const permissionsResponseSchema = z.object({
  data: z.array(z.object({ permission: z.string().min(1), status: z.string() })),
});

export type MetaTokenResponse = z.infer<typeof tokenResponseSchema>;

export interface MetaInstagramAccount {
  id: string;
  username?: string;
}

export interface MetaPage {
  id: string;
  name: string;
  accessToken: string;
  instagramAccount: MetaInstagramAccount | null;
}

export class MetaRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code?: number,
    readonly providerMessage?: string,
    readonly transient = false
  ) {
    super(
      providerMessage
        ? `Meta request failed with status ${status}: ${providerMessage}`
        : `Meta request failed with status ${status}`
    );
    this.name = 'MetaRequestError';
  }
}

export function getMetaOAuthConfig() {
  const credentials = getMetaAppCredentials();
  if (!credentials) throw new Error('META_APP_ID and META_APP_SECRET are not configured');

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  const redirectUri =
    process.env.META_OAUTH_REDIRECT_URI?.trim() ||
    (siteUrl ? `${siteUrl.replace(/\/$/, '')}${META_CALLBACK_PATH}` : '');
  if (!redirectUri) {
    throw new Error('META_OAUTH_REDIRECT_URI or NEXT_PUBLIC_SITE_URL is not configured');
  }
  const parsedRedirectUri = new URL(redirectUri);
  if (parsedRedirectUri.pathname !== META_CALLBACK_PATH) {
    throw new Error(`META_OAUTH_REDIRECT_URI must target ${META_CALLBACK_PATH}`);
  }
  if (process.env.NODE_ENV === 'production' && parsedRedirectUri.protocol !== 'https:') {
    throw new Error('META_OAUTH_REDIRECT_URI must use HTTPS in production');
  }

  const version = metaGraphVersion();
  return {
    appId: credentials.appId,
    appSecret: credentials.appSecret,
    redirectUri: parsedRedirectUri.toString(),
    authorizeUrl: `https://www.facebook.com/${version}/dialog/oauth`,
    graphBaseUrl: `${META_GRAPH_ORIGIN}/${version}`,
  };
}

export function isMetaOAuthClientConfigured(): boolean {
  try {
    getMetaOAuthConfig();
    return true;
  } catch {
    return false;
  }
}

export function createMetaAuthorizationRequest(): { authorizationUrl: string; state: string } {
  const config = getMetaOAuthConfig();
  const state = randomOAuthState();
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: config.appId,
    redirect_uri: config.redirectUri,
    state,
  });
  // Facebook Login for Business asks for the permissions saved in a
  // configuration; the classic dialog takes them as scopes.
  const loginConfigId = metaLoginConfigId();
  if (loginConfigId) {
    params.set('config_id', loginConfigId);
    params.set('override_default_response_type', 'true');
  } else {
    params.set('scope', META_OAUTH_SCOPES.join(','));
  }
  return { authorizationUrl: `${config.authorizeUrl}?${params.toString()}`, state };
}

/** Proves that a Graph call comes from this app's server: HMAC-SHA256 of the token, keyed by the app secret. */
export function metaAppSecretProof(accessToken: string, appSecret: string): string {
  return createHmac('sha256', appSecret).update(accessToken, 'utf8').digest('hex');
}

export async function withMetaTimeout<T>(
  operation: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), META_REQUEST_TIMEOUT_MS);
  try {
    return await operation(controller.signal);
  } finally {
    clearTimeout(timeout);
  }
}

async function readMetaError(response: Response): Promise<MetaRequestError> {
  const payload: unknown = await response.json().catch(() => null);
  const parsed = graphErrorSchema.safeParse(payload);
  if (!parsed.success) return new MetaRequestError(response.status);
  const { message, code, is_transient: transient } = parsed.data.error;
  return new MetaRequestError(response.status, code, message?.slice(0, 300), Boolean(transient));
}

export interface MetaGraphRequest {
  method?: 'GET' | 'POST' | 'DELETE';
  /** Path below the versioned Graph base URL, for example `/me/accounts`. */
  path: string;
  accessToken: string;
  params?: Record<string, string>;
  fetchImpl?: MetaFetch;
}

/**
 * Calls the Graph API with the token in the Authorization header (so it stays
 * out of URLs and logs) and an appsecret_proof parameter. GET and DELETE send
 * parameters in the query; POST sends them as a form body.
 */
export async function metaGraphRequest<T>(
  request: MetaGraphRequest,
  schema: z.ZodType<T>
): Promise<T> {
  const method = request.method ?? 'GET';
  const params = new URLSearchParams(request.params);
  // The vault signs its own calls, with an app secret OmniPost need not hold.
  if (request.accessToken !== VAULT_HELD_TOKEN) {
    // Publishing needs only the app secret, not the OAuth redirect settings.
    const credentials = getMetaAppCredentials();
    if (!credentials) throw new Error('META_APP_ID and META_APP_SECRET are not configured');
    params.set('appsecret_proof', metaAppSecretProof(request.accessToken, credentials.appSecret));
  }
  const url = new URL(`${META_GRAPH_ORIGIN}/${metaGraphVersion()}${request.path}`);
  if (method !== 'POST') url.search = params.toString();
  const fetchImpl = request.fetchImpl ?? fetch;

  return withMetaTimeout(async signal => {
    const response = await fetchImpl(url.toString(), {
      method,
      headers: {
        Authorization: `Bearer ${request.accessToken}`,
        ...(method === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      },
      ...(method === 'POST' ? { body: params } : {}),
      cache: 'no-store',
      signal,
    });
    if (!response.ok) throw await readMetaError(response);
    const parsed = schema.safeParse(await response.json());
    if (!parsed.success) {
      throw new MetaRequestError(502, undefined, 'Meta returned an unexpected response');
    }
    return parsed.data;
  });
}

async function requestToken(params: Record<string, string>): Promise<MetaTokenResponse> {
  const config = getMetaOAuthConfig();
  return withMetaTimeout(async signal => {
    // POST keeps the app secret and the code out of the request URL.
    const response = await fetch(`${config.graphBaseUrl}/oauth/access_token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: config.appId,
        client_secret: config.appSecret,
        ...params,
      }),
      cache: 'no-store',
      signal,
    });
    if (!response.ok) throw await readMetaError(response);
    return tokenResponseSchema.parse(await response.json());
  });
}

export async function exchangeMetaAuthorizationCode(code: string): Promise<MetaTokenResponse> {
  return requestToken({ code, redirect_uri: getMetaOAuthConfig().redirectUri });
}

/**
 * Swaps a short-lived user token (about an hour) for a long-lived one (about 60
 * days). Page tokens read with a long-lived user token do not expire.
 */
export async function exchangeMetaLongLivedToken(
  shortLivedToken: string
): Promise<MetaTokenResponse> {
  return requestToken({ grant_type: 'fb_exchange_token', fb_exchange_token: shortLivedToken });
}

/** Lists the Pages the member granted, with each Page's token and linked Instagram account. */
export async function fetchMetaPages(userAccessToken: string): Promise<MetaPage[]> {
  const response = await metaGraphRequest(
    {
      path: '/me/accounts',
      accessToken: userAccessToken,
      params: {
        fields: 'id,name,access_token,instagram_business_account{id,username}',
        limit: '100',
      },
    },
    pagesResponseSchema
  );
  return response.data.flatMap(page =>
    page.access_token
      ? [
          {
            id: page.id,
            name: page.name || 'Facebook Page',
            accessToken: page.access_token,
            instagramAccount: page.instagram_business_account
              ? {
                  id: page.instagram_business_account.id,
                  username: page.instagram_business_account.username,
                }
              : null,
          },
        ]
      : []
  );
}

/** Returns the permissions the member actually granted (they can untick some in the dialog). */
export async function fetchMetaGrantedPermissions(userAccessToken: string): Promise<string[]> {
  const response = await metaGraphRequest(
    { path: '/me/permissions', accessToken: userAccessToken },
    permissionsResponseSchema
  );
  return response.data.filter(entry => entry.status === 'granted').map(entry => entry.permission);
}
