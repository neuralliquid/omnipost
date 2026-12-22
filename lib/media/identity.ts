/**
 * Access tokens from the app's managed identity, for Azure Blob Storage and for
 * other services that accept Entra tokens, such as phoenix-vault.
 *
 * App Service exposes IDENTITY_ENDPOINT and IDENTITY_HEADER. Tokens are cached
 * per identity and resource until five minutes before they expire. A token is never logged.
 */

const STORAGE_RESOURCE = 'https://storage.azure.com/';
const MANAGED_IDENTITY_API_VERSION = '2019-08-01';
const TOKEN_TIMEOUT_MS = 5_000;
const REFRESH_MARGIN_MS = 5 * 60_000;

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export class StorageTokenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StorageTokenError';
  }
}

const cache = new Map<string, { token: string; expiresAt: number }>();

/** Clears cached tokens. For tests. */
export function clearStorageTokenCache(): void {
  cache.clear();
}

function expiryFrom(body: { expires_on?: unknown; expires_in?: unknown }, now: number): number {
  const expiresOn = Number(body.expires_on);
  if (Number.isFinite(expiresOn) && expiresOn > 0) return expiresOn * 1000;
  const expiresIn = Number(body.expires_in);
  if (Number.isFinite(expiresIn) && expiresIn > 0) return now + expiresIn * 1000;
  return now + 10 * 60_000;
}

export function getStorageAccessToken(
  managedIdentityClientId: string,
  options: { fetchImpl?: FetchLike; now?: () => number } = {}
): Promise<string> {
  return getManagedIdentityToken(managedIdentityClientId, STORAGE_RESOURCE, options);
}

/** A token for any resource the app's managed identity may call. */
export async function getManagedIdentityToken(
  managedIdentityClientId: string,
  resource: string,
  options: { fetchImpl?: FetchLike; now?: () => number } = {}
): Promise<string> {
  const now = options.now ?? Date.now;
  const cacheKey = `${managedIdentityClientId}\n${resource}`;
  const cached = cache.get(cacheKey);
  if (cached && cached.expiresAt - REFRESH_MARGIN_MS > now()) return cached.token;

  const endpoint = process.env.IDENTITY_ENDPOINT?.trim();
  const header = process.env.IDENTITY_HEADER?.trim();
  if (!endpoint || !header) {
    throw new StorageTokenError('No managed identity is available to this app');
  }

  const url = new URL(endpoint);
  url.searchParams.set('resource', resource);
  url.searchParams.set('api-version', MANAGED_IDENTITY_API_VERSION);
  if (managedIdentityClientId) url.searchParams.set('client_id', managedIdentityClientId);

  const fetchImpl: FetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TOKEN_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetchImpl(url.toString(), {
      headers: { 'X-IDENTITY-HEADER': header },
      signal: controller.signal,
    });
  } catch {
    throw new StorageTokenError('The managed identity endpoint could not be reached');
  } finally {
    clearTimeout(timeout);
  }
  if (response.status < 200 || response.status >= 300) {
    throw new StorageTokenError(`The managed identity endpoint returned ${response.status}`);
  }

  const body = (await response.json().catch(() => ({}))) as {
    access_token?: unknown;
    expires_on?: unknown;
    expires_in?: unknown;
  };
  if (typeof body.access_token !== 'string' || !body.access_token) {
    throw new StorageTokenError('The managed identity endpoint returned no token');
  }
  cache.set(cacheKey, {
    token: body.access_token,
    expiresAt: expiryFrom(body, now()),
  });
  return body.access_token;
}
