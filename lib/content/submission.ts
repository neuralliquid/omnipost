/**
 * One content submission across several platforms. It keeps the jobs already queued, so a
 * retry after a partial failure queues only the platforms that failed and never a second
 * copy of the ones that succeeded.
 */
export interface ContentSubmission {
  contentId: string;
  jobIds: Record<string, string>;
  /** The time the user asked for ('now' or the chosen local time) when it was resolved. */
  timeRequest?: string;
  /** The resolved ISO time sent to the scheduler, reused on retries so requests stay identical. */
  scheduledTime?: string;
}

export interface PlatformSubmissionResult {
  slug: string;
  name: string;
  status: 'queued' | 'failed';
  jobId?: string;
  error?: string;
}

export interface SubmissionPlatform {
  slug: string;
  name: string;
}

export interface SubmissionResult {
  /** Job ids for every platform, in the order given, once all are queued. */
  jobIds: string[];
  /** One line per platform that failed this time. Empty when everything is queued. */
  failures: string[];
  /** Names of the platforms that are queued so far. */
  queued: string[];
  /** One entry per platform, in the order given, so the page can show each platform's outcome. */
  platformResults: PlatformSubmissionResult[];
}

/**
 * The scheduler idempotency key for one platform of one submission. The scheduler returns the
 * existing job for a repeated key, so a retry after a lost response never queues a second post.
 */
export function submissionIdempotencyKey(contentId: string, platformSlug: string): string {
  return `content-new:v1:${contentId}:${platformSlug}`;
}

/**
 * Resolves the scheduled time once per request and reuses it on retries. "Publish now" must
 * not move forward on every retry, because the scheduler treats a different time under the
 * same idempotency key as a conflicting request.
 */
export function resolveSubmissionTime(
  submission: ContentSubmission,
  mode: 'now' | 'schedule',
  scheduledInput: string,
  now: Date = new Date()
): string {
  const timeRequest = mode === 'now' ? 'now' : `at:${scheduledInput}`;
  if (submission.timeRequest === timeRequest && submission.scheduledTime) {
    return submission.scheduledTime;
  }
  const resolved = mode === 'now' ? now.toISOString() : new Date(scheduledInput).toISOString();
  submission.timeRequest = timeRequest;
  submission.scheduledTime = resolved;
  return resolved;
}

export async function queueRemainingPlatforms<P extends SubmissionPlatform>(
  submission: ContentSubmission,
  platforms: P[],
  queueOne: (platform: P) => Promise<string>
): Promise<SubmissionResult> {
  const pending = platforms.filter(platform => !submission.jobIds[platform.slug]);
  const results = await Promise.allSettled(
    pending.map(async platform => {
      const jobId = await queueOne(platform);
      submission.jobIds[platform.slug] = jobId;
      return jobId;
    })
  );

  const errorsBySlug = new Map<string, string>();
  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      errorsBySlug.set(
        pending[index].slug,
        result.reason instanceof Error ? result.reason.message : 'Failed to queue the post'
      );
    }
  });

  const failures = pending
    .filter(platform => errorsBySlug.has(platform.slug))
    .map(platform => `${platform.name}: ${errorsBySlug.get(platform.slug)}`);
  const queued = platforms.filter(platform => submission.jobIds[platform.slug]);

  return {
    jobIds: failures.length > 0 ? [] : queued.map(platform => submission.jobIds[platform.slug]),
    failures,
    queued: queued.map(platform => platform.name),
    platformResults: platforms.map(platform => {
      const jobId = submission.jobIds[platform.slug];
      return jobId
        ? { slug: platform.slug, name: platform.name, status: 'queued' as const, jobId }
        : {
            slug: platform.slug,
            name: platform.name,
            status: 'failed' as const,
            error: errorsBySlug.get(platform.slug) ?? 'Not queued',
          };
    }),
  };
}

/** The message shown when some platforms failed, naming what is already queued. */
export function describeSubmissionFailure(result: SubmissionResult): string {
  const lines = [...result.failures];
  if (result.queued.length > 0) {
    lines.push(`Already queued: ${result.queued.join(', ')}. Trying again only queues the rest.`);
  }
  return lines.join(' ');
}
