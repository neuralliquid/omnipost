import { NextResponse } from 'next/server';
import { isAuthenticated } from '@/app/api/_utils/auth';
import { Errors, withErrorHandling } from '@/app/api/_utils/errors';
import { withRateLimit, RateLimitPresets } from '@/app/api/_utils/rateLimit';
import { sanitizeText } from '@/app/api/_utils/sanitize';
import {
  AiAssistError,
  aiAssistRequestSchema,
  isAiAssistAvailable,
  runAiAssist,
} from '@/lib/ai/assist';

/** Whether AI assistance is set up, so the UI can show a button or a "needs setup" hint. */
export const GET = withRateLimit(
  withErrorHandling(async () => {
    if (!(await isAuthenticated())) {
      return Errors.unauthorized('Authentication required');
    }
    return NextResponse.json({ available: isAiAssistAvailable() });
  }),
  '/api/ai/assist',
  RateLimitPresets.GENERAL
);

/** Returns a suggestion only. Nothing is saved or published from here. */
export const POST = withRateLimit(
  withErrorHandling(async request => {
    if (!(await isAuthenticated())) {
      return Errors.unauthorized('Authentication required');
    }

    const parsed = aiAssistRequestSchema.safeParse(await request.json());
    if (!parsed.success) {
      return Errors.badRequest('Invalid AI assist request', parsed.error.flatten());
    }

    try {
      const result = await runAiAssist({
        ...parsed.data,
        text: sanitizeText(parsed.data.text),
        platform: parsed.data.platform ? sanitizeText(parsed.data.platform) : undefined,
      });
      return NextResponse.json(result);
    } catch (error) {
      if (error instanceof AiAssistError) {
        const status = error.code === 'AI_UNAVAILABLE' ? 503 : 502;
        return NextResponse.json({ error: error.message, code: error.code }, { status });
      }
      return Errors.internalServerError();
    }
  }),
  '/api/ai/assist',
  RateLimitPresets.AI_SERVICE
);
