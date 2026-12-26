import { NextResponse } from 'next/server';
import { getVerifiedCurrentUserId } from '@/app/api/_utils/auth';
import { Errors, withErrorHandling } from '@/app/api/_utils/errors';
import { RateLimitPresets, withRateLimit } from '@/app/api/_utils/rateLimit';
import { HOV_IMPORT_MAX_BYTES, houseOfVeritasSaleSchema } from '@/lib/campaigns/house-of-veritas';
import { importHouseOfVeritasSale } from '@/lib/campaigns/import-house-of-veritas';
import { campaignErrorResponse } from '../../_errors';

/** An authenticated member imports a portable public sale draft into their own account. */
export const POST = withRateLimit(
  withErrorHandling(async request => {
    const userId = await getVerifiedCurrentUserId();
    if (!userId) return Errors.unauthorized('Authentication required');

    const body = await request.text();
    if (Buffer.byteLength(body, 'utf8') > HOV_IMPORT_MAX_BYTES) {
      return Errors.badRequest('Sale draft is too large');
    }
    let input: unknown;
    try {
      input = JSON.parse(body);
    } catch {
      return Errors.badRequest('Invalid sale draft JSON');
    }
    const parsed = houseOfVeritasSaleSchema.safeParse(input);
    if (!parsed.success) return Errors.badRequest('Invalid House of Veritas sale draft');

    try {
      const result = await importHouseOfVeritasSale(userId, parsed.data);
      return NextResponse.json(result, { status: result.created ? 201 : 200 });
    } catch (error) {
      return campaignErrorResponse(error) ?? Errors.internalServerError();
    }
  }),
  '/api/campaigns/import/house-of-veritas',
  RateLimitPresets.GENERAL
);
