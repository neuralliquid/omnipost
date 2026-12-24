import { NextResponse } from 'next/server';
import { getCurrentUserId, isAuthenticated } from '@/app/api/_utils/auth';
import { Errors, withErrorHandling } from '@/app/api/_utils/errors';
import { RateLimitPresets, withRateLimit } from '@/app/api/_utils/rateLimit';
import { disconnectLinkedInPage } from '@/lib/platforms/linkedin/page-repository';

/** Works while Page posting is switched off too, so a stored connection can always be removed. */
export const DELETE = withRateLimit(
  withErrorHandling(async () => {
    if (!(await isAuthenticated())) return Errors.unauthorized();
    const userId = await getCurrentUserId();
    if (!userId) return Errors.unauthorized();

    return NextResponse.json({ disconnected: await disconnectLinkedInPage(userId) });
  }),
  '/api/platforms/linkedin-page',
  RateLimitPresets.AUTH,
  'AUTH'
);
