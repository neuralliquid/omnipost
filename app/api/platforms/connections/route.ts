import { NextResponse } from 'next/server';
import { getCurrentUserId, isAuthenticated } from '@/app/api/_utils/auth';
import { Errors, withErrorHandling } from '@/app/api/_utils/errors';
import { RateLimitPresets, withRateLimit } from '@/app/api/_utils/rateLimit';
import { isPlatformTokenEncryptionConfigured } from '@/lib/platforms/x/crypto';
import { isXOAuthClientConfigured } from '@/lib/platforms/x/oauth';
import { getXConnectionStatus } from '@/lib/platforms/x/repository';
import { getPlatformCapacitySignals } from '@/lib/platforms/capacity';
import { isLinkedInOAuthClientConfigured } from '@/lib/platforms/linkedin/oauth';
import { getLinkedInConnectionStatus } from '@/lib/platforms/linkedin/repository';
import { isLinkedInPagesEnabled } from '@/lib/platforms/linkedin/pages';
import { getLinkedInPageConnectionStatus } from '@/lib/platforms/linkedin/page-repository';
import { getStoredPlatformConnection } from '@/lib/platforms/account-status';
import { isMetaOAuthClientConfigured } from '@/lib/platforms/meta/oauth';
import { isTikTokOAuthClientConfigured } from '@/lib/platforms/tiktok/oauth';
import { isVaultProvider } from '@/lib/vault/config';

export const GET = withRateLimit(
  withErrorHandling(async () => {
    if (!(await isAuthenticated())) return Errors.unauthorized();
    const userId = await getCurrentUserId();
    if (!userId) return Errors.unauthorized();

    const x = {
      ...(await getXConnectionStatus(userId)),
      configured:
        (isVaultProvider('x') || isXOAuthClientConfigured()) &&
        isPlatformTokenEncryptionConfigured(),
    };
    const linkedin = {
      ...(await getLinkedInConnectionStatus(userId)),
      configured:
        (isVaultProvider('linkedin') || isLinkedInOAuthClientConfigured()) &&
        isPlatformTokenEncryptionConfigured(),
    };
    const tokensConfigured = isPlatformTokenEncryptionConfigured();
    const linkedinPage = {
      ...(await getLinkedInPageConnectionStatus(userId)),
      configured: isLinkedInPagesEnabled() && tokensConfigured,
    };
    const metaConfigured =
      (isVaultProvider('meta') || isMetaOAuthClientConfigured()) && tokensConfigured;
    const [facebook, instagram, tiktok] = await Promise.all([
      getStoredPlatformConnection(userId, 'facebook'),
      getStoredPlatformConnection(userId, 'instagram'),
      getStoredPlatformConnection(userId, 'tiktok'),
    ]);
    const capacity = await getPlatformCapacitySignals(userId);
    return NextResponse.json(
      {
        connections: {
          twitter: x,
          linkedin,
          'linkedin-page': linkedinPage,
          facebook: { ...facebook, configured: metaConfigured },
          instagram: { ...instagram, configured: metaConfigured },
          tiktok: {
            ...tiktok,
            configured:
              (isVaultProvider('tiktok') || isTikTokOAuthClientConfigured()) && tokensConfigured,
          },
        },
        capacity,
      },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  }),
  '/api/platforms/connections',
  RateLimitPresets.GENERAL
);
