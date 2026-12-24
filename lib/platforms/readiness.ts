import { getPlatformBySlug } from '@/lib/config/platforms';
import { isPlatformTokenEncryptionConfigured } from '@/lib/platforms/x/crypto';
import { isXOAuthClientConfigured } from '@/lib/platforms/x/oauth';
import { getXConnectionStatus } from '@/lib/platforms/x/repository';
import { isLinkedInOAuthClientConfigured } from '@/lib/platforms/linkedin/oauth';
import { getLinkedInConnectionStatus } from '@/lib/platforms/linkedin/repository';
import { isLinkedInPagesEnabled } from '@/lib/platforms/linkedin/pages';
import { getLinkedInPageConnectionStatus } from '@/lib/platforms/linkedin/page-repository';
import {
  getConnectedProviderAccountId,
  getStoredPlatformConnection,
} from '@/lib/platforms/account-status';
import { isMetaOAuthClientConfigured } from '@/lib/platforms/meta/oauth';
import { isTikTokOAuthClientConfigured } from '@/lib/platforms/tiktok/oauth';
import { isVaultProvider } from '@/lib/vault/config';

export type LivePublishingPlatform =
  | 'twitter'
  | 'linkedin'
  | 'linkedin-page'
  | 'facebook'
  | 'instagram'
  | 'tiktok';

export type PublishReadiness =
  | {
      canPublish: true;
      platform: LivePublishingPlatform;
      /** The connected provider account, which scheduled jobs are bound to. */
      accountId?: string;
    }
  | {
      canPublish: false;
      platform: string;
      reason: 'unknown' | 'coming_soon' | 'unconfigured' | 'disconnected';
      message: string;
    };

const LIVE_PLATFORMS: Record<
  LivePublishingPlatform,
  {
    label: string;
    isConfigured: () => boolean;
    isConnected: (userId: string) => Promise<boolean>;
  }
> = {
  twitter: {
    label: 'X',
    isConfigured: () => isVaultProvider('x') || isXOAuthClientConfigured(),
    isConnected: async userId => (await getXConnectionStatus(userId)).connected,
  },
  linkedin: {
    label: 'LinkedIn',
    isConfigured: () => isVaultProvider('linkedin') || isLinkedInOAuthClientConfigured(),
    isConnected: async userId => (await getLinkedInConnectionStatus(userId)).connected,
  },
  'linkedin-page': {
    label: 'LinkedIn Page',
    isConfigured: isLinkedInPagesEnabled,
    isConnected: async userId => (await getLinkedInPageConnectionStatus(userId)).connected,
  },
  facebook: {
    label: 'Facebook',
    isConfigured: () => isVaultProvider('meta') || isMetaOAuthClientConfigured(),
    isConnected: async userId => (await getStoredPlatformConnection(userId, 'facebook')).connected,
  },
  instagram: {
    label: 'Instagram',
    isConfigured: () => isVaultProvider('meta') || isMetaOAuthClientConfigured(),
    isConnected: async userId => (await getStoredPlatformConnection(userId, 'instagram')).connected,
  },
  tiktok: {
    label: 'TikTok',
    isConfigured: () => isVaultProvider('tiktok') || isTikTokOAuthClientConfigured(),
    isConnected: async userId => (await getStoredPlatformConnection(userId, 'tiktok')).connected,
  },
};

function isLivePlatform(slug: string): slug is LivePublishingPlatform {
  return Object.prototype.hasOwnProperty.call(LIVE_PLATFORMS, slug);
}

export async function getPublishReadiness(
  userId: string,
  platformSlug: string
): Promise<PublishReadiness> {
  const normalizedSlug = platformSlug.toLowerCase();
  const platform = getPlatformBySlug(normalizedSlug);
  if (!platform) {
    return {
      canPublish: false,
      platform: normalizedSlug,
      reason: 'unknown',
      message: 'This publishing platform is not supported',
    };
  }
  if (platform.comingSoon || !isLivePlatform(platform.slug)) {
    return {
      canPublish: false,
      platform: platform.slug,
      reason: 'coming_soon',
      message: `${platform.name} publishing is coming soon`,
    };
  }
  const live = LIVE_PLATFORMS[platform.slug];
  if (!live.isConfigured() || !isPlatformTokenEncryptionConfigured()) {
    return {
      canPublish: false,
      platform: platform.slug,
      reason: 'unconfigured',
      message: `${live.label} publishing is not configured`,
    };
  }
  if (!(await live.isConnected(userId))) {
    return {
      canPublish: false,
      platform: platform.slug,
      reason: 'disconnected',
      message: `Connect ${live.label} before publishing`,
    };
  }
  const accountId = await getConnectedProviderAccountId(userId, platform.slug);
  return { canPublish: true, platform: platform.slug, accountId: accountId ?? undefined };
}
