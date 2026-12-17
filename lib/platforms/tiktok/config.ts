/**
 * TikTok Content Posting API configuration.
 *
 * TikTok keeps every post from an unaudited app private (SELF_ONLY). TIKTOK_APP_AUDITED
 * records that TikTok's audit has passed, so public posting can be offered.
 * Videos posted from a URL need that URL's domain verified in the TikTok developer
 * portal; TIKTOK_MEDIA_DOMAIN_VERIFIED records that it is.
 */

function readEnv(name: string): string {
  return (process.env[name] ?? process.env[`CUSTOMCONNSTR_${name}`] ?? '').trim();
}

export const TIKTOK_PLATFORM_ID = 'tiktok';

export function getTikTokAppCredentials(): { clientKey: string; clientSecret: string } | null {
  const clientKey = readEnv('TIKTOK_CLIENT_KEY');
  const clientSecret = readEnv('TIKTOK_CLIENT_SECRET');
  if (!clientKey || !clientSecret) return null;
  return { clientKey, clientSecret };
}

export function isTikTokAppConfigured(): boolean {
  return getTikTokAppCredentials() !== null;
}

export function isTikTokAppAudited(): boolean {
  return readEnv('TIKTOK_APP_AUDITED').toLowerCase() === 'true';
}

export function isTikTokMediaDomainVerified(): boolean {
  return readEnv('TIKTOK_MEDIA_DOMAIN_VERIFIED').toLowerCase() === 'true';
}
