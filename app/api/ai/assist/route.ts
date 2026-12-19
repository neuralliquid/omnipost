import { NextResponse } from 'next/server';
import { getCurrentUserId, isAuthenticated } from '@/app/api/_utils/auth';
import { Errors, withErrorHandling } from '@/app/api/_utils/errors';
import { withRateLimit, RateLimitPresets } from '@/app/api/_utils/rateLimit';
import { sanitizeText } from '@/app/api/_utils/sanitize';
import {
  AiAssistError,
  aiAssistRequestSchema,
  isAiAssistAvailable,
  runAiAssist,
} from '@/lib/ai/assist';
import { countAssistsToday, dailyAssistLimit, recordAssist } from '@/lib/ai/usage';
import { z } from 'zod';

/** The message field is what the client's error handling surfaces to the member. */
function failure(message: string, code: string, status: number) {
  return NextResponse.json({ error: message, message, code }, { status });
}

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

/** Suggestions currently being generated, per member, on this instance. */
const inFlight = new Map<string, number>();

/** Returns a suggestion only. Nothing is saved or published from here. */
export const POST = withRateLimit(
  withErrorHandling(async request => {
    if (!(await isAuthenticated())) {
      return Errors.unauthorized('Authentication required');
    }

    const userId = await getCurrentUserId();
    if (!userId) {
      return Errors.unauthorized('User ID not found');
    }

    const parsed = aiAssistRequestSchema.safeParse(await request.json());
    if (!parsed.success) {
      return Errors.badRequest('Invalid AI assist request', z.flattenError(parsed.error));
    }

    // The Sluice key has one shared budget; this keeps a single member from spending all of it.
    // If the count cannot be read the request goes ahead: the gateway budget is the hard stop.
    //
    // The audit row is written after the call, so the database count lags behind running
    // requests. Requests still in flight on this instance are counted as well. The slot is taken
    // and the others snapshotted in one synchronous step, BEFORE the first await: nothing can
    // interleave there, so a request that finishes while this one reads the count is either in
    // the count or in `othersPending`. It can be in both, which errs toward refusing the last slot
    // rather than allowing one too many. Across instances the overshoot is bounded by the
    // per-minute IP rate limit.
    const limit = dailyAssistLimit();
    const othersPending = inFlight.get(userId) ?? 0;
    inFlight.set(userId, othersPending + 1);
    try {
      const used = await countAssistsToday(userId);
      if (used !== null && used + othersPending >= limit) {
        return failure(
          `You have used today’s ${limit} AI suggestions. The count starts over at midnight UTC.`,
          'AI_DAILY_LIMIT',
          429
        );
      }

      const { result, evidence } = await runAiAssist({
        ...parsed.data,
        text: sanitizeText(parsed.data.text),
        platform: parsed.data.platform ? sanitizeText(parsed.data.platform) : undefined,
      });
      // A failed audit write must not throw away a suggestion the member already paid for.
      await recordAssist(userId, evidence).catch(() => undefined);
      return NextResponse.json({
        ...result,
        // `used` was read before this request finished, so subtract the larger of the requests
        // that were running when it started and the ones running now. Two overlapping requests
        // at 48 of 50 then both report that nothing is left, not that one remains.
        remainingToday:
          used === null
            ? null
            : Math.max(
                limit - used - 1 - Math.max(othersPending, (inFlight.get(userId) ?? 1) - 1),
                0
              ),
      });
    } catch (error) {
      if (error instanceof AiAssistError) {
        const status =
          error.code === 'AI_UNAVAILABLE'
            ? 503
            : error.code === 'AI_BUDGET_EXCEEDED' || error.code === 'AI_BUSY'
              ? 429
              : 502;
        return failure(error.message, error.code, status);
      }
      return Errors.internalServerError();
    } finally {
      const left = (inFlight.get(userId) ?? 1) - 1;
      if (left > 0) inFlight.set(userId, left);
      else inFlight.delete(userId);
    }
  }),
  '/api/ai/assist',
  RateLimitPresets.AI_SERVICE
);
