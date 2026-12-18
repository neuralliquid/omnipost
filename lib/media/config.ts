/**
 * Media storage configuration.
 *
 * Uploads go to an Azure Blob Storage container through a container SAS URL with
 * create and write permission. MEDIA_PUBLIC_BASE_URL is the public address the
 * platforms fetch the files from (the container URL, or a CDN in front of it).
 */

function readEnv(name: string): string {
  return (process.env[name] ?? process.env[`CUSTOMCONNSTR_${name}`] ?? '').trim();
}

export interface MediaStorageConfig {
  containerSasUrl: URL;
  publicBaseUrl: URL;
}

export function getMediaStorageConfig(): MediaStorageConfig | null {
  const sas = readEnv('AZURE_MEDIA_CONTAINER_SAS_URL');
  const base = readEnv('MEDIA_PUBLIC_BASE_URL');
  if (!sas || !base) return null;
  try {
    const containerSasUrl = new URL(sas);
    const publicBaseUrl = new URL(base);
    if (containerSasUrl.protocol !== 'https:' || publicBaseUrl.protocol !== 'https:') return null;
    if (!containerSasUrl.searchParams.get('sig')) return null;
    return { containerSasUrl, publicBaseUrl };
  } catch {
    return null;
  }
}

export function isMediaStorageConfigured(): boolean {
  return getMediaStorageConfig() !== null;
}
