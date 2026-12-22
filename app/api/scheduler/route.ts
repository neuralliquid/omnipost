/**
 * Scheduler API Routes
 * GET - List scheduled jobs
 * POST - Create new scheduled job
 */

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getScheduler } from '@/lib/scheduler';
import { SchedulerQueueError } from '@/lib/scheduler/prisma-queue';
import type { JobStatus } from '@/lib/scheduler/types';
import { isAuthenticated, getCurrentUserId } from '@/app/api/_utils/auth';
import { Errors, withErrorHandling } from '@/app/api/_utils/errors';
import { withRateLimit, RateLimitPresets } from '@/app/api/_utils/rateLimit';
import { sanitizeText, validateAndSanitize } from '@/app/api/_utils/sanitize';
import { getPublishReadiness } from '@/lib/platforms/readiness';
import { assertApprovedForQueue } from '@/lib/campaigns/repository';
import { campaignErrorResponse } from '@/app/api/campaigns/_errors';
import { tikTokPostSettingsSchema } from '@/lib/platforms/tiktok/post-settings';
import { TIKTOK_PLATFORM_ID } from '@/lib/platforms/tiktok/config';

// ── Zod Schemas ──────────────────────────────────────────────────────────

const listJobsQuerySchema = z.object({
  status: z
    .enum([
      'pending',
      'scheduled',
      'processing',
      'published',
      'failed',
      'dead',
      'reconciliation_required',
      'cancelled',
    ])
    .optional(),
  campaignId: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});

const jobContentSchema = z.object({
  text: z
    .string()
    .min(1, 'Content text is required')
    .max(100_000, 'Content text too large')
    .transform(val => sanitizeText(val)),
  mediaUrls: z.array(z.string().url()).optional(),
  hashtags: z.array(z.string()).optional(),
  mentions: z.array(z.string()).optional(),
  isThread: z.boolean().optional(),
  threadParts: z
    .array(
      z.object({
        order: z.number().int().min(0),
        text: z
          .string()
          .min(1)
          .transform(val => sanitizeText(val)),
        mediaUrls: z.array(z.string().url()).optional(),
      })
    )
    .optional(),
  /** What the person chose on the TikTok post screen; required for TikTok posts. */
  tiktok: tikTokPostSettingsSchema.optional(),
});

const createJobSchema = z
  .object({
    type: z.enum(['campaign_post', 'series_promotion', 'standalone']),
    campaignId: z.string().min(1).optional(),
    campaignVersion: z.number().int().positive().optional(),
    contentHash: z
      .string()
      .regex(/^sha256:[a-f0-9]{64}$/)
      .optional(),
    variantId: z.string().min(1).optional(),
    contentId: z.string().min(1, 'contentId is required'),
    platformId: z.string().min(1, 'platformId is required'),
    content: jobContentSchema,
    scheduledTime: z.string().refine(val => !Number.isNaN(new Date(val).getTime()), {
      message: 'Invalid scheduledTime format',
    }),
    timezone: z.string().optional(),
    maxAttempts: z.number().int().min(1).max(20).optional(),
    idempotencyKey: z.string().min(8).max(200).optional(),
    /** The platform account the person saw when scheduling; the job is refused if it changed. */
    expectedAccountId: z.string().min(1).max(200).optional(),
  })
  .superRefine((value, context) => {
    if (value.platformId === TIKTOK_PLATFORM_ID && !value.content.tiktok) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['content', 'tiktok'],
        message: 'Choose who can see the TikTok post and confirm the TikTok declaration first',
      });
    }
    if (value.platformId === TIKTOK_PLATFORM_ID && !value.expectedAccountId) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['expectedAccountId'],
        message: 'Reload the page so OmniPost can show which TikTok account the post goes to',
      });
    }
    if (value.type !== 'campaign_post') return;
    for (const field of ['campaignId', 'campaignVersion', 'contentHash', 'variantId'] as const) {
      if (value[field] === undefined) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: [field],
          message: `${field} is required for campaign posts`,
        });
      }
    }
  });

function isIdempotencyConflict(error: unknown): boolean {
  return (
    (error instanceof SchedulerQueueError && error.code === 'IDEMPOTENCY_CONFLICT') ||
    (typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'IDEMPOTENCY_CONFLICT')
  );
}

/**
 * Whether a replayed job was scheduled for another account than the one the
 * caller saw. The idempotency fingerprint leaves the account out, so a retry
 * after a reconnect would otherwise get the old account's job back as success.
 */
function isReplayForAnotherAccount(
  job: { targetAccountId?: string },
  expectedAccountId: string | undefined
): boolean {
  return Boolean(
    expectedAccountId && job.targetAccountId && job.targetAccountId !== expectedAccountId
  );
}

// ── Route Handlers ───────────────────────────────────────────────────────

/**
 * GET /api/scheduler
 * List scheduled jobs with optional filters (user-scoped)
 */
export const GET = withRateLimit(
  withErrorHandling(async (request: Request) => {
    if (!(await isAuthenticated())) {
      return Errors.unauthorized('Authentication required');
    }

    const currentUserId = await getCurrentUserId();
    if (!currentUserId) {
      return Errors.unauthorized('User ID not found');
    }

    const { searchParams } = new URL(request.url);
    const queryInput = {
      status: searchParams.get('status') || undefined,
      campaignId: searchParams.get('campaignId') || undefined,
      limit: searchParams.get('limit') || undefined,
      offset: searchParams.get('offset') || undefined,
    };

    const validation = validateAndSanitize(listJobsQuerySchema, queryInput);
    if (!validation.success) {
      return Errors.badRequest('Invalid query parameters: ' + validation.errors.join(', '));
    }

    const { status, campaignId, limit, offset } = validation.data;
    const scheduler = getScheduler();

    const result = await scheduler.listJobs({
      userId: currentUserId,
      status: status as JobStatus | undefined,
      campaignId,
      limit,
      offset,
    });

    return NextResponse.json({
      jobs: result.jobs,
      count: result.jobs.length,
      total: result.total,
    });
  }),
  '/api/scheduler',
  RateLimitPresets.GENERAL
);

/**
 * POST /api/scheduler
 * Create a new scheduled job (user-scoped)
 */
export const POST = withRateLimit(
  withErrorHandling(async (request: Request) => {
    if (!(await isAuthenticated())) {
      return Errors.unauthorized('Authentication required');
    }

    const currentUserId = await getCurrentUserId();
    if (!currentUserId) {
      return Errors.unauthorized('User ID not found');
    }

    const body = await request.json();

    const validation = validateAndSanitize(createJobSchema, body);
    if (!validation.success) {
      return Errors.badRequest('Invalid input: ' + validation.errors.join(', '));
    }

    const data = validation.data;
    const scheduler = getScheduler();
    const requestScheduleInput = {
      type: data.type,
      campaignId: data.campaignId,
      campaignVersion: data.campaignVersion,
      approvedContentHash: data.contentHash,
      variantId: data.variantId,
      contentId: data.contentId,
      platformId: data.platformId,
      content: data.content,
      idempotencyContent: data.content,
      scheduledTime: data.scheduledTime,
      timezone: data.timezone,
      maxAttempts: data.maxAttempts,
      createdBy: currentUserId,
      idempotencyKey: data.idempotencyKey,
    };

    if (data.type === 'campaign_post' && data.idempotencyKey) {
      try {
        const replay = await scheduler.findIdempotentReplay(requestScheduleInput);
        if (replay) {
          if (isReplayForAnotherAccount(replay.job, data.expectedAccountId)) {
            return Errors.conflict(
              'This post was already scheduled for a different account. Reload the page to see which account is connected.'
            );
          }
          return NextResponse.json({ job: replay.job }, { status: 200 });
        }
      } catch (error) {
        if (isIdempotencyConflict(error)) {
          return Errors.conflict('Idempotency key already identifies another scheduler request');
        }
        throw error;
      }
    }

    const readiness = await getPublishReadiness(currentUserId, data.platformId);
    if (!readiness.canPublish) {
      return Errors.badRequest(readiness.message);
    }
    if (data.expectedAccountId && readiness.accountId !== data.expectedAccountId) {
      return Errors.conflict(
        'The connected account changed since this page loaded. Reload the page to see which account the post will go to.'
      );
    }

    let approvalBinding: Awaited<ReturnType<typeof assertApprovedForQueue>> | undefined;
    if (
      data.type === 'campaign_post' &&
      data.campaignId &&
      data.campaignVersion &&
      data.contentHash &&
      data.variantId
    ) {
      try {
        approvalBinding = await assertApprovedForQueue({
          userId: currentUserId,
          campaignId: data.campaignId,
          version: data.campaignVersion,
          contentId: data.contentId,
          variantId: data.variantId,
          platformId: data.platformId,
          contentHash: data.contentHash,
        });
      } catch (error) {
        return campaignErrorResponse(error) ?? Errors.internalServerError();
      }
    }

    let scheduled;
    try {
      const scheduleInput = {
        ...requestScheduleInput,
        targetAccountId: readiness.accountId,
        campaignVersionId: approvalBinding?.versionId,
        approvedContentHash: approvalBinding?.contentHash,
        // The approved version carries the post's words and media; the TikTok
        // choices are made on the post screen at scheduling time, so they ride along.
        content: approvalBinding
          ? {
              ...approvalBinding.content,
              ...(data.content.tiktok ? { tiktok: data.content.tiktok } : {}),
            }
          : data.content,
      };
      scheduled = approvalBinding
        ? await scheduler.scheduleCampaignWithAudit(scheduleInput, {
            campaignId: approvalBinding.campaignRowId,
            campaignVersionId: approvalBinding.versionId,
            contentId: data.contentId,
            variantId: data.variantId!,
            platformId: data.platformId,
            contentHash: approvalBinding.contentHash,
            requestedBy: currentUserId,
          })
        : await scheduler.scheduleWithResult(scheduleInput);
    } catch (error) {
      if (isIdempotencyConflict(error)) {
        return Errors.conflict('Idempotency key already identifies another scheduler request');
      }
      throw error;
    }

    if (!scheduled.created && isReplayForAnotherAccount(scheduled.job, data.expectedAccountId)) {
      return Errors.conflict(
        'This post was already scheduled for a different account. Reload the page to see which account is connected.'
      );
    }

    return NextResponse.json({ job: scheduled.job }, { status: scheduled.created ? 201 : 200 });
  }),
  '/api/scheduler',
  RateLimitPresets.GENERAL
);
