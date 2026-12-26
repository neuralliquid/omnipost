/**
 * External Identity Provider Abstraction
 *
 * Provides an abstraction layer for integrating with external identity
 * providers (OAuth, SAML, OIDC). Calls an external identity API server
 * to discover available providers, initiate auth flows, and handle
 * callbacks.
 *
 * Falls back gracefully to email/password-only auth when the external
 * API is unavailable or the feature flag is disabled.
 */

import featureFlags from '../featureFlags';
import { createHash } from 'crypto';
import { isVaultInUse, vaultIdentityProviderId, vaultIdentityResource } from '../vault/config';
import { isSigningKey, UnknownSigningKeyError, verifyIdToken, type SigningKey } from './id-token';
import {
  getIdentityAuthorities,
  getIdentityAuthority,
  mystiraProviderId,
  type IdentityAuthority,
} from './identity-authorities';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface IdentityProviderConfig {
  /** Base URL of the external identity API */
  apiUrl: string;
  /** API key for authenticating with the identity service */
  apiKey: string;
}

interface OidcDiscoveryDocument {
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint?: string;
  end_session_endpoint?: string;
  /** The issuer exactly as it appears in its tokens. Set for strict providers. */
  issuer?: string;
  /** The issuer's published signing keys. Set for strict providers. */
  keys?: SigningKey[];
}

export interface AuthProvider {
  /** Provider identifier, e.g. 'google', 'github', 'microsoft', 'saml' */
  id: string;
  /** Human-readable display name */
  name: string;
  /** Whether this provider is currently enabled */
  enabled: boolean;
  /** Icon identifier for UI rendering */
  icon?: string;
  /** Authentication protocol */
  type: 'oauth' | 'saml' | 'oidc';
}

export interface ExternalAuthResult {
  success: boolean;
  user?: {
    externalId: string;
    email: string;
    name: string;
    avatar?: string;
    provider: string;
  };
  token?: string;
  /** Identity's own tokens, kept when phoenix-vault needs them to check the person. */
  session?: { accessToken: string; refreshToken: string; expiresIn: number };
  error?: string;
}

export interface ExternalAuthRedirect {
  /** The URL the client should redirect to for authentication */
  redirectUrl: string;
}

export interface LinkAccountResult {
  success: boolean;
  error?: string;
}

// ---------------------------------------------------------------------------
// Cache
// ---------------------------------------------------------------------------

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

let providersCache: CacheEntry<AuthProvider[]> | null = null;
const oidcDiscoveryCache = new Map<string, CacheEntry<OidcDiscoveryDocument>>();

// ---------------------------------------------------------------------------
// Configuration helpers
// ---------------------------------------------------------------------------

function getConfig(): IdentityProviderConfig | null {
  const flag = featureFlags.externalIdentityProvider as
    | { enabled: boolean; apiUrl?: string }
    | undefined;
  const apiUrl = flag?.apiUrl || process.env.IDENTITY_API_URL;
  const apiKey = process.env.IDENTITY_API_KEY;
  const envEnabled = process.env.EXTERNAL_IDENTITY_PROVIDER_ENABLED === 'true';

  if (!flag?.enabled && !envEnabled) {
    return null;
  }

  if (!apiUrl || !apiKey) {
    return null;
  }

  return { apiUrl, apiKey };
}

function sameIssuer(advertised: unknown, configured: string): advertised is string {
  if (typeof advertised !== 'string') return false;
  return advertised.replace(/\/+$/, '') === configured;
}

async function fetchSigningKeys(jwksUri: string): Promise<SigningKey[]> {
  const response = await fetch(jwksUri, { method: 'GET', signal: AbortSignal.timeout(5000) });
  if (!response.ok) return [];
  const data = (await response.json()) as { keys?: unknown };
  return Array.isArray(data.keys) ? data.keys.filter(isSigningKey) : [];
}

/**
 * The provider's endpoints. A strict provider also has to advertise the configured
 * issuer and publish usable signing keys, or it counts as not ready and stays hidden.
 */
async function getOidcDiscovery(
  config: IdentityAuthority,
  options: { refresh?: boolean } = {}
): Promise<OidcDiscoveryDocument | null> {
  const cached = oidcDiscoveryCache.get(config.issuerUrl);
  if (cached && Date.now() < cached.expiresAt && !options.refresh) {
    return cached.data;
  }

  try {
    const response = await fetch(`${config.issuerUrl}/.well-known/openid-configuration`, {
      method: 'GET',
      signal: AbortSignal.timeout(5000),
    });

    if (!response.ok) {
      console.warn(`[IdentityProvider] OIDC discovery returned ${response.status}`);
      return null;
    }

    const data = (await response.json()) as Partial<OidcDiscoveryDocument> & { jwks_uri?: string };
    if (!data.authorization_endpoint || !data.token_endpoint) {
      console.warn('[IdentityProvider] OIDC discovery document is missing required endpoints');
      return null;
    }

    const discovery: OidcDiscoveryDocument = {
      authorization_endpoint: data.authorization_endpoint,
      token_endpoint: data.token_endpoint,
      userinfo_endpoint: data.userinfo_endpoint,
      end_session_endpoint: data.end_session_endpoint,
    };

    if (config.strict) {
      if (!sameIssuer(data.issuer, config.issuerUrl)) {
        console.warn(`[IdentityProvider] ${config.providerName} advertises another issuer`);
        return null;
      }
      const keys = data.jwks_uri ? await fetchSigningKeys(data.jwks_uri) : [];
      if (keys.length === 0) {
        console.warn(`[IdentityProvider] ${config.providerName} publishes no usable signing key`);
        return null;
      }
      discovery.issuer = data.issuer;
      discovery.keys = keys;
    }

    oidcDiscoveryCache.set(config.issuerUrl, {
      data: discovery,
      expiresAt: Date.now() + CACHE_TTL_MS,
    });

    return discovery;
  } catch (error) {
    console.warn('[IdentityProvider] Failed to discover OIDC metadata', error);
    return null;
  }
}

/** The ID token's claims, after fetching the keys again if the issuer has just changed them. */
async function verifiedClaims(
  config: IdentityAuthority,
  discovery: OidcDiscoveryDocument,
  idToken: string,
  nonce: string
): Promise<Record<string, unknown>> {
  const check = ({ issuer, keys }: OidcDiscoveryDocument) =>
    verifyIdToken(idToken, {
      issuer: issuer ?? '',
      keys: keys ?? [],
      clientId: config.clientId,
      nonce,
    });
  try {
    return check(discovery);
  } catch (error) {
    if (!(error instanceof UnknownSigningKeyError)) throw error;
    const renewed = await getOidcDiscovery(config, { refresh: true });
    if (!renewed) throw error;
    return check(renewed);
  }
}

/**
 * Default provider list returned when external identity API is unavailable.
 * This ensures email/password auth always works.
 */
const EMAIL_ONLY_PROVIDERS: AuthProvider[] = [];

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Fetches available authentication providers from the external identity API.
 *
 * Results are cached for 5 minutes to reduce load on the external service.
 * Falls back to an empty list (email/password only) when:
 *   - The feature flag is disabled
 *   - Environment variables are not configured
 *   - The external API is unreachable
 */
export async function getAvailableProviders(): Promise<AuthProvider[]> {
  // Check cache first
  if (providersCache && Date.now() < providersCache.expiresAt) {
    return providersCache.data;
  }

  const authorities = getIdentityAuthorities();
  if (authorities.length > 0) {
    const discovered = await Promise.all(authorities.map(authority => getOidcDiscovery(authority)));
    const providers = authorities
      .filter((_, index) => discovered[index] !== null)
      .map(({ providerId, providerName }) => ({
        id: providerId,
        name: providerName,
        enabled: true,
        type: 'oidc' as const,
      }));

    if (providers.length > 0) {
      // A provider that is down now may be back in a moment, so keep only a full list.
      if (providers.length === authorities.length) {
        providersCache = { data: providers, expiresAt: Date.now() + CACHE_TTL_MS };
      }
      return providers;
    }
  }

  const config = getConfig();
  if (!config) {
    return EMAIL_ONLY_PROVIDERS;
  }

  try {
    const response = await fetch(`${config.apiUrl}/providers`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(5000),
    });

    if (!response.ok) {
      console.warn(
        `[IdentityProvider] External API returned ${response.status} — falling back to email/password`
      );
      return EMAIL_ONLY_PROVIDERS;
    }

    const data: unknown = await response.json();

    if (!Array.isArray(data)) {
      console.warn('[IdentityProvider] Unexpected response shape — falling back to email/password');
      return EMAIL_ONLY_PROVIDERS;
    }

    const providers = (data as Array<Record<string, unknown>>).map(item => ({
      id: String(item.id ?? ''),
      name: String(item.name ?? ''),
      enabled: Boolean(item.enabled),
      icon: item.icon ? String(item.icon) : undefined,
      type: validateProviderType(item.type),
    }));

    // Cache the result
    providersCache = {
      data: providers,
      expiresAt: Date.now() + CACHE_TTL_MS,
    };

    return providers;
  } catch (error) {
    console.warn(
      '[IdentityProvider] Failed to reach external API — falling back to email/password',
      error
    );
    return EMAIL_ONLY_PROVIDERS;
  }
}

/**
 * Initiates an external authentication flow by requesting a redirect URL
 * from the identity API.
 *
 * @param providerId - The provider to authenticate with (e.g. 'google')
 * @param redirectUrl - The URL to redirect back to after authentication
 * @param options.nonce - Ties the ID token to this sign-in. Used with strict providers
 * @param options.reauthenticate - Have the provider ask who the person is, even when it knows
 * @returns The redirect URL or null if the service is unavailable
 */
export async function initiateExternalAuth(
  providerId: string,
  redirectUrl: string,
  state?: string,
  codeChallenge?: string,
  options: { nonce?: string; reauthenticate?: boolean } = {}
): Promise<ExternalAuthRedirect | null> {
  const oidcConfig = getIdentityAuthority(providerId);
  if (oidcConfig) {
    const discovery = await getOidcDiscovery(oidcConfig);
    if (!discovery) {
      return null;
    }

    const authUrl = new URL(discovery.authorization_endpoint);
    authUrl.searchParams.set('client_id', oidcConfig.clientId);
    authUrl.searchParams.set('redirect_uri', redirectUrl);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('scope', oidcConfig.scope);
    if (vaultTrusts(providerId)) {
      // The vault accepts only a token bound to it, and scheduled posts need one
      // while the person is away, hence the refresh token.
      const scopes = new Set([...oidcConfig.scope.split(/\s+/), 'profile', 'offline_access']);
      authUrl.searchParams.set('scope', [...scopes].filter(Boolean).join(' '));
      authUrl.searchParams.set('resource', vaultIdentityResource());
    }
    if (state) {
      authUrl.searchParams.set('state', state);
    }
    if (codeChallenge) {
      authUrl.searchParams.set('code_challenge', codeChallenge);
      authUrl.searchParams.set('code_challenge_method', 'S256');
    }
    if (oidcConfig.strict) {
      if (!options.nonce) return null;
      authUrl.searchParams.set('nonce', options.nonce);
    }
    // With two providers, signing out of OmniPost ends only one session, so the other
    // one could keep answering for the wrong person.
    if (options.reauthenticate && (oidcConfig.strict || getIdentityAuthorities().length > 1)) {
      authUrl.searchParams.set('prompt', 'login');
    }

    return { redirectUrl: authUrl.toString() };
  }

  const config = getConfig();
  if (!config) {
    return null;
  }

  try {
    const response = await fetch(`${config.apiUrl}/auth/initiate`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ providerId, redirectUrl }),
      signal: AbortSignal.timeout(10000),
    });

    if (!response.ok) {
      console.error(
        `[IdentityProvider] Failed to initiate auth for provider "${providerId}": ${response.status}`
      );
      return null;
    }

    const data: unknown = await response.json();
    const result = data as Record<string, unknown>;

    if (!result.redirectUrl || typeof result.redirectUrl !== 'string') {
      console.error('[IdentityProvider] Missing redirectUrl in initiate response');
      return null;
    }

    return { redirectUrl: result.redirectUrl };
  } catch (error) {
    console.error('[IdentityProvider] Error initiating external auth:', error);
    return null;
  }
}

/**
 * Exchanges an authorization code with the external identity API for user
 * information.
 *
 * @param providerId - The provider that issued the code
 * @param code - The authorization code from the OAuth callback
 * @returns The authentication result with user info, or a failure result
 */
export async function handleAuthCallback(
  providerId: string,
  code: string,
  redirectUrl?: string,
  codeVerifier?: string,
  nonce?: string
): Promise<ExternalAuthResult> {
  const oidcConfig = getIdentityAuthority(providerId);
  if (oidcConfig) {
    const { providerName } = oidcConfig;
    if (!redirectUrl) {
      return { success: false, error: 'Missing redirect URL for OIDC callback' };
    }
    if (!codeVerifier) {
      return { success: false, error: 'Missing PKCE verifier for OIDC callback' };
    }

    const discovery = await getOidcDiscovery(oidcConfig);
    if (!discovery) {
      return { success: false, error: `${providerName} metadata is unavailable` };
    }

    try {
      const tokenBody = new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUrl,
        client_id: oidcConfig.clientId,
        client_secret: oidcConfig.clientSecret,
        code_verifier: codeVerifier,
      });

      const tokenResponse = await fetch(discovery.token_endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: tokenBody.toString(),
        signal: AbortSignal.timeout(10000),
      });

      if (!tokenResponse.ok) {
        return { success: false, error: `${providerName} token exchange failed` };
      }

      const tokenData = (await tokenResponse.json()) as Record<string, unknown>;
      const accessToken =
        typeof tokenData.access_token === 'string' ? tokenData.access_token : null;
      const idToken = typeof tokenData.id_token === 'string' ? tokenData.id_token : null;

      const userInfoClaims =
        accessToken && discovery.userinfo_endpoint
          ? await fetchUserInfo(discovery.userinfo_endpoint, accessToken)
          : null;
      let claims = userInfoClaims ?? decodeJwtPayload(idToken);
      if (oidcConfig.strict) {
        if (!idToken || !nonce) {
          return { success: false, error: `${providerName} did not return a usable ID token` };
        }
        const proven = await verifiedClaims(oidcConfig, discovery, idToken, nonce);
        // The signed token says who this is. Userinfo may only add details about them.
        claims = userInfoClaims?.sub === proven.sub ? { ...userInfoClaims, ...proven } : proven;
        // An address the provider hasn't verified must not claim anything here.
        if (claims.email_verified !== true) claims = { ...claims, email: undefined };
      }

      if (!claims) {
        return { success: false, error: `${providerName} did not return user claims` };
      }

      const externalId = stringClaim(claims, 'sub');
      if (!externalId) {
        return { success: false, error: `${providerName} response is missing subject` };
      }

      const email =
        stringClaim(claims, 'email') ||
        `${stableSubjectAlias(externalId)}@${oidcConfig.placeholderEmailDomain}`;
      const name =
        stringClaim(claims, 'name') ||
        stringClaim(claims, 'preferred_username') ||
        stringClaim(claims, 'given_name') ||
        email.split('@')[0] ||
        'OmniPost User';

      return {
        success: true,
        user: {
          externalId,
          email,
          name,
          avatar: stringClaim(claims, 'picture') ?? undefined,
          provider: providerId,
        },
        token: idToken ?? undefined,
        ...sessionFrom(providerId, tokenData),
      };
    } catch (error) {
      console.error(`[IdentityProvider] Error handling ${providerName} callback:`, error);
      return { success: false, error: `Failed to communicate with ${providerName}` };
    }
  }

  const config = getConfig();
  if (!config) {
    return { success: false, error: 'External identity provider is not configured' };
  }

  try {
    const response = await fetch(`${config.apiUrl}/auth/callback`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ providerId, code }),
      signal: AbortSignal.timeout(10000),
    });

    if (!response.ok) {
      const errorBody: unknown = await response.json().catch(() => null);
      const errorMessage =
        (errorBody as Record<string, unknown> | null)?.error ?? 'Authentication failed';
      return { success: false, error: String(errorMessage) };
    }

    const data: unknown = await response.json();
    const result = data as Record<string, unknown>;

    if (!result.user || typeof result.user !== 'object') {
      return { success: false, error: 'Invalid response from identity provider' };
    }

    const user = result.user as Record<string, unknown>;

    return {
      success: true,
      user: {
        externalId: String(user.externalId ?? ''),
        email: String(user.email ?? ''),
        name: String(user.name ?? ''),
        avatar: user.avatar ? String(user.avatar) : undefined,
        provider: providerId,
      },
      token: result.token ? String(result.token) : undefined,
    };
  } catch (error) {
    console.error('[IdentityProvider] Error handling auth callback:', error);
    return { success: false, error: 'Failed to communicate with identity provider' };
  }
}

/**
 * Links an external identity to a local user account.
 *
 * @param userId - The local user ID
 * @param providerId - The external provider ID (e.g. 'google')
 * @param externalId - The user's ID in the external provider
 * @returns Success/failure result
 */
export async function linkExternalAccount(
  userId: string,
  providerId: string,
  externalId: string
): Promise<LinkAccountResult> {
  const config = getConfig();
  if (!config) {
    return { success: false, error: 'External identity provider is not configured' };
  }

  try {
    const response = await fetch(`${config.apiUrl}/accounts/link`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ userId, providerId, externalId }),
      signal: AbortSignal.timeout(10000),
    });

    if (!response.ok) {
      const errorBody: unknown = await response.json().catch(() => null);
      const errorMessage =
        (errorBody as Record<string, unknown> | null)?.error ?? 'Failed to link account';
      return { success: false, error: String(errorMessage) };
    }

    return { success: true };
  } catch (error) {
    console.error('[IdentityProvider] Error linking external account:', error);
    return { success: false, error: 'Failed to communicate with identity provider' };
  }
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/** The vault checks people with one provider, so only that one's sign-ins are bound to it. */
function vaultTrusts(providerId: string): boolean {
  return isVaultInUse() && providerId === vaultIdentityProviderId();
}

function sessionFrom(
  providerId: string,
  tokenData: Record<string, unknown>
): Pick<ExternalAuthResult, 'session'> {
  const {
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_in: expiresIn,
  } = tokenData;
  if (
    !vaultTrusts(providerId) ||
    typeof accessToken !== 'string' ||
    typeof refreshToken !== 'string' ||
    typeof expiresIn !== 'number' ||
    expiresIn <= 0
  ) {
    return {};
  }
  return { session: { accessToken, refreshToken, expiresIn } };
}

/** The identity provider did not renew a sign-in. */
export class IdentityRefreshError extends Error {
  constructor(
    /** True when the sign-in has ended and the person must sign in again. */
    readonly definitive: boolean
  ) {
    super(definitive ? 'The Identity sign-in has ended' : 'Identity could not be reached');
    this.name = 'IdentityRefreshError';
  }
}

/**
 * Swaps a refresh token for new tokens. Identity accepts each refresh token once.
 * The token must come from the provider the vault trusts.
 */
export async function refreshIdentityTokens(
  refreshToken: string
): Promise<{ accessToken: string; refreshToken: string; expiresIn: number }> {
  const config = getIdentityAuthority(vaultIdentityProviderId());
  const discovery = config ? await getOidcDiscovery(config) : null;
  if (!config || !discovery) throw new IdentityRefreshError(false);

  let status: number;
  let data: Record<string, unknown>;
  try {
    const response = await fetch(discovery.token_endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: config.clientId,
        client_secret: config.clientSecret,
      }).toString(),
      signal: AbortSignal.timeout(10000),
    });
    status = response.status;
    data = ((await response.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  } catch {
    throw new IdentityRefreshError(false);
  }
  if (status !== 200) throw new IdentityRefreshError(data.error === 'invalid_grant');
  const { access_token: accessToken, refresh_token: next, expires_in: expiresIn } = data;
  if (
    typeof accessToken !== 'string' ||
    typeof next !== 'string' ||
    typeof expiresIn !== 'number'
  ) {
    // The old token is spent and no usable one came back.
    throw new IdentityRefreshError(true);
  }
  return { accessToken, refreshToken: next, expiresIn };
}

function validateProviderType(value: unknown): 'oauth' | 'saml' | 'oidc' {
  if (value === 'oauth' || value === 'saml' || value === 'oidc') {
    return value;
  }
  return 'oauth'; // default
}

async function fetchUserInfo(
  userInfoEndpoint: string,
  accessToken: string
): Promise<Record<string, unknown> | null> {
  try {
    const response = await fetch(userInfoEndpoint, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      signal: AbortSignal.timeout(10000),
    });

    if (!response.ok) {
      return null;
    }

    return (await response.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function decodeJwtPayload(token: string | null): Record<string, unknown> | null {
  if (!token) {
    return null;
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    return null;
  }

  try {
    const payload = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const paddedPayload = payload.padEnd(payload.length + ((4 - (payload.length % 4)) % 4), '=');
    return JSON.parse(Buffer.from(paddedPayload, 'base64').toString('utf8')) as Record<
      string,
      unknown
    >;
  } catch {
    return null;
  }
}

function stringClaim(claims: Record<string, unknown>, key: string): string | null {
  const value = claims[key];
  return typeof value === 'string' && value.trim() ? value : null;
}

function stableSubjectAlias(subject: string): string {
  return createHash('sha256').update(subject).digest('hex').slice(0, 16);
}

/** True for the stand-in address given to an account whose provider shared no email. */
export function isPlaceholderEmail(email: string): boolean {
  return /^[0-9a-f]{16}@identity\.(mystira\.app|celladoresystems\.com)$/.test(email);
}

/**
 * Where to send the browser on sign-out so the identity provider's own session ends too.
 * Without it the provider still knows the person, and the next sign-in goes straight through.
 *
 * The provider only returns to addresses registered for this client, which are bare origins.
 * `providerId` is the provider the person signed in with, when that is known.
 * Returns null when OIDC sign-in is off or the provider has no sign-out address.
 */
export async function getProviderSignOutUrl(
  publicOrigin: string,
  providerId: string = mystiraProviderId()
): Promise<string | null> {
  const config = getIdentityAuthority(providerId);
  if (!config) return null;

  const discovery = await getOidcDiscovery(config);
  if (!discovery?.end_session_endpoint) return null;

  const signOutUrl = new URL(discovery.end_session_endpoint);
  signOutUrl.searchParams.set('client_id', config.clientId);
  signOutUrl.searchParams.set('post_logout_redirect_uri', publicOrigin);
  return signOutUrl.toString();
}

/**
 * Clears the providers cache. Useful for testing or when configuration changes.
 */
export function clearProvidersCache(): void {
  providersCache = null;
  oidcDiscoveryCache.clear();
}
