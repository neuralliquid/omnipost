import { isGatewayEnabled } from '@/lib/clients/sluice-gateway';
import { isMediaStorageConfigured } from '@/lib/media/config';
import { getStoredPlatformConnection } from '@/lib/platforms/account-status';
import { isLinkedInOAuthClientConfigured } from '@/lib/platforms/linkedin/oauth';
import { isMetaAppConfigured, isMetaAppReviewApproved } from '@/lib/platforms/meta/config';
import {
  isTikTokAppAudited,
  isTikTokAppConfigured,
  isTikTokMediaDomainVerified,
} from '@/lib/platforms/tiktok/config';
import { isPlatformTokenEncryptionConfigured } from '@/lib/platforms/x/crypto';
import { SETUP_STEPS, type SetupStepId, type SetupStepStatus, type SetupStepView } from './steps';

function isAirtableConfigured(): boolean {
  return Boolean(
    process.env.AIRTABLE_API_KEY && process.env.AIRTABLE_BASE_ID && process.env.AIRTABLE_TABLE_NAME
  );
}

async function isConnected(userId: string, platform: string): Promise<boolean> {
  try {
    return (await getStoredPlatformConnection(userId, platform)).connected;
  } catch {
    return false;
  }
}

/** Works out which manual steps are still pending for this member and this deployment. */
export async function getSetupSteps(userId: string): Promise<SetupStepView[]> {
  const [linkedin, facebook, instagram, tiktok] = await Promise.all([
    isConnected(userId, 'linkedin'),
    isConnected(userId, 'facebook'),
    isConnected(userId, 'instagram'),
    isConnected(userId, 'tiktok'),
  ]);

  const done: Record<SetupStepId, boolean | 'outside'> = {
    'token-encryption': isPlatformTokenEncryptionConfigured(),
    'linkedin-app': isLinkedInOAuthClientConfigured(),
    'linkedin-connect': linkedin,
    'ai-import': isGatewayEnabled() && Boolean(process.env.SLUICE_API_KEY),
    'media-storage': isMediaStorageConfigured(),
    'meta-app': isMetaAppConfigured(),
    'meta-review': isMetaAppReviewApproved(),
    'meta-connect': facebook,
    'instagram-connect': instagram,
    'tiktok-app': isTikTokAppConfigured(),
    'tiktok-audit': isTikTokAppAudited(),
    'tiktok-domain': isTikTokMediaDomainVerified(),
    'tiktok-connect': tiktok,
    'paid-ads': 'outside',
    'outreach-list': isAirtableConfigured(),
  };

  return SETUP_STEPS.map(step => {
    const value = done[step.id];
    const status: SetupStepStatus = value === 'outside' ? 'outside' : value ? 'done' : 'pending';
    return { ...step, status };
  });
}
