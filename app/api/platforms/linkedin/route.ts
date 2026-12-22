import { NextResponse } from 'next/server';
import { getCurrentUserId, isAuthenticated } from '@/app/api/_utils/auth';
import { Errors, withErrorHandling } from '@/app/api/_utils/errors';
import { RateLimitPresets, withRateLimit } from '@/app/api/_utils/rateLimit';
import { disconnectLinkedInAccount } from '@/lib/platforms/linkedin/repository';
import { vaultDisconnectResponse } from '@/lib/vault/connect';

export const DELETE = withRateLimit(
  withErrorHandling(async () => {
    if (!(await isAuthenticated())) return Errors.unauthorized();
    const userId = await getCurrentUserId();
    if (!userId) return Errors.unauthorized();

    const viaVault = await vaultDisconnectResponse('linkedin', userId);
    if (viaVault) return viaVault;

    const disconnected = await disconnectLinkedInAccount(userId);
    return NextResponse.json({ disconnected });
  }),
  '/api/platforms/linkedin',
  RateLimitPresets.AUTH,
  'AUTH'
);
