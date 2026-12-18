import { NextResponse } from 'next/server';
import { getCurrentUserId, isAuthenticated } from '@/app/api/_utils/auth';
import { Errors, withErrorHandling } from '@/app/api/_utils/errors';
import { RateLimitPresets, withRateLimit } from '@/app/api/_utils/rateLimit';
import { disconnectLinkedInAccount } from '@/lib/platforms/linkedin/repository';

export const DELETE = withRateLimit(
  withErrorHandling(async () => {
    if (!(await isAuthenticated())) return Errors.unauthorized();
    const userId = await getCurrentUserId();
    if (!userId) return Errors.unauthorized();

    const disconnected = await disconnectLinkedInAccount(userId);
    return NextResponse.json({ disconnected });
  }),
  '/api/platforms/linkedin',
  RateLimitPresets.AUTH,
  'AUTH'
);
