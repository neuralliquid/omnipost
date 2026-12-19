import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUserId, isAuthenticated } from '@/app/api/_utils/auth';
import { createErrorResponse, Errors, withErrorHandling } from '@/app/api/_utils/errors';
import { RateLimitPresets, withRateLimit } from '@/app/api/_utils/rateLimit';
import {
  AI_IMPORT_MAX_PLAN_LENGTH,
  CampaignAiImportError,
  importCampaignWithAi,
} from '@/lib/campaigns/ai-import';

const importRequestSchema = z
  .object({
    plan: z.string().trim().min(20, 'Paste the campaign plan').max(AI_IMPORT_MAX_PLAN_LENGTH),
    landingUrl: z
      .string()
      .url()
      .max(2048)
      .refine(value => new URL(value).protocol === 'https:', 'Landing URL must use HTTPS')
      .optional(),
    utmCampaign: z
      .string()
      .regex(/^[a-z0-9._-]{1,64}$/)
      .optional(),
    timezone: z.string().min(1).max(100).optional(),
  })
  .strict();

/** Turns a pasted campaign plan into a draft campaign for review. Nothing is saved. */
export const POST = withRateLimit(
  withErrorHandling(async request => {
    if (!(await isAuthenticated())) return Errors.unauthorized('Authentication required');
    const userId = await getCurrentUserId();
    if (!userId) return Errors.unauthorized('User ID not found');

    const validation = importRequestSchema.safeParse(await request.json().catch(() => null));
    if (!validation.success) {
      return Errors.badRequest('Invalid import request', z.flattenError(validation.error));
    }

    try {
      return NextResponse.json(await importCampaignWithAi(validation.data));
    } catch (error) {
      if (error instanceof CampaignAiImportError) {
        const status =
          error.code === 'AI_IMPORT_UNAVAILABLE'
            ? 503
            : error.code === 'AI_IMPORT_INVALID'
              ? 422
              : 502;
        return createErrorResponse(error.message, status, undefined, error.code);
      }
      throw error;
    }
  }),
  '/api/campaigns/import/ai',
  RateLimitPresets.AI_SERVICE
);
