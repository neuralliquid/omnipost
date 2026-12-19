/**
 * Media storage configuration.
 *
 * Uploads go to an Azure Blob Storage container in one of two ways:
 *
 * - App identity (the Celladore deploy): MEDIA_STORAGE_CONTAINER_URL is the
 *   container address and the app signs in with its managed identity
 *   (MEDIA_MANAGED_IDENTITY_CLIENT_ID picks a user-assigned one). The container
 *   stays private and OmniPost serves files itself under /media, so
 *   MEDIA_PUBLIC_BASE_URL is https://<site>/media.
 * - SAS: AZURE_MEDIA_CONTAINER_SAS_URL is a container SAS URL with create and
 *   write permission, and MEDIA_PUBLIC_BASE_URL is the public address the
 *   platforms fetch files from (the container URL, or a CDN in front of it).
 *
 * The app identity wins when both are set.
 */

function readEnv(name: string): string {
  return (process.env[name] ?? process.env[`CUSTOMCONNSTR_${name}`] ?? '').trim();
}

export interface SasMediaStorageConfig {
  containerSasUrl: URL;
  publicBaseUrl: URL;
}

export interface IdentityMediaStorageConfig {
  /** Container address without a query, for example https://acct.blob.core.windows.net/media. */
  containerUrl: URL;
  /** Client ID of a user-assigned managed identity; empty means the app's own identity. */
  managedIdentityClientId: string;
  publicBaseUrl: URL;
}

export type MediaStorageConfig = SasMediaStorageConfig | IdentityMediaStorageConfig;

export function usesManagedIdentity(
  config: MediaStorageConfig
): config is IdentityMediaStorageConfig {
  return 'containerUrl' in config;
}

function httpsUrl(value: string): URL | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

/** The container OmniPost reads and writes with its managed identity, or null. */
export function getIdentityMediaStorageConfig(): IdentityMediaStorageConfig | null {
  const containerUrl = httpsUrl(readEnv('MEDIA_STORAGE_CONTAINER_URL'));
  const publicBaseUrl = httpsUrl(readEnv('MEDIA_PUBLIC_BASE_URL'));
  if (!containerUrl || !publicBaseUrl) return null;
  // The container address must not carry a SAS or any other query.
  if (containerUrl.search || containerUrl.hash) return null;
  return {
    containerUrl,
    managedIdentityClientId: readEnv('MEDIA_MANAGED_IDENTITY_CLIENT_ID'),
    publicBaseUrl,
  };
}

export function getMediaStorageConfig(): MediaStorageConfig | null {
  const identity = getIdentityMediaStorageConfig();
  if (identity) return identity;

  const containerSasUrl = httpsUrl(readEnv('AZURE_MEDIA_CONTAINER_SAS_URL'));
  const publicBaseUrl = httpsUrl(readEnv('MEDIA_PUBLIC_BASE_URL'));
  if (!containerSasUrl || !publicBaseUrl) return null;
  if (!containerSasUrl.searchParams.get('sig')) return null;
  return { containerSasUrl, publicBaseUrl };
}

export function isMediaStorageConfigured(): boolean {
  return getMediaStorageConfig() !== null;
}
