import { NextResponse } from 'next/server';
import { getCurrentUserId, isAuthenticated } from '@/app/api/_utils/auth';
import { Errors, withErrorHandling } from '@/app/api/_utils/errors';
import { RateLimitPresets, withRateLimit } from '@/app/api/_utils/rateLimit';
import { disconnectMetaAccounts } from '@/lib/platforms/meta/repository';
import { vaultDisconnectResponse } from '@/lib/vault/connect';

/** Disconnects both the Facebook Page and its Instagram account, which share one token. */
export const DELETE = withRateLimit(
  withErrorHandling(async () => {
    if (!(await isAuthenticated())) return Errors.unauthorized();
    const userId = await getCurrentUserId();
    if (!userId) return Errors.unauthorized();

    const viaVault = await vaultDisconnectResponse('meta', userId);
    if (viaVault) return viaVault;

    const disconnected = await disconnectMetaAccounts(userId);
    return NextResponse.json({ disconnected });
  }),
  '/api/platforms/meta',
  RateLimitPresets.AUTH,
  'AUTH'
);
