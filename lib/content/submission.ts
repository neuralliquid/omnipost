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
  /**
   * The hashtags first sent for each platform. The scheduler fingerprints the raw array, so a
   * retry must replay exactly these even if hashtag normalisation changes between visits.
   */
  hashtags?: Record<string, string[]>;
}

/**
 * Thrown by a platform's queue call when the scheduler answered and refused the request, so
 * the post is known not to be queued. Any other error (a dropped connection, a server error,
 * an unreadable reply) leaves the outcome unknown: the scheduler may have queued it.
 */
export class SchedulerRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SchedulerRejectedError';
  }
}

export interface PlatformSubmissionResult {
  slug: string;
  name: string;
  /**
   * 'failed' means the scheduler refused it. 'unconfirmed' means no clear answer came back,
   * so it may be queued; trying again with the same idempotency key never queues it twice.
   */
  status: 'queued' | 'failed' | 'unconfirmed';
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
  /** Names of the platforms whose outcome is unknown this time. */
  unconfirmed: string[];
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

/**
 * The hashtags for one platform of this submission, fixed on first use and replayed on retries.
 * `compute` runs only the first time, so a restored submission keeps the payload it first sent.
 */
export function resolveSubmissionHashtags(
  submission: ContentSubmission,
  platformSlug: string,
  compute: () => string[]
): string[] {
  const frozen = submission.hashtags?.[platformSlug];
  if (frozen) return frozen;
  const tags = compute();
  submission.hashtags = { ...submission.hashtags, [platformSlug]: tags };
  return tags;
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
  const unconfirmedSlugs = new Set<string>();
  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      const slug = pending[index].slug;
      errorsBySlug.set(
        slug,
        result.reason instanceof Error ? result.reason.message : 'Failed to queue the post'
      );
      if (!(result.reason instanceof SchedulerRejectedError)) unconfirmedSlugs.add(slug);
    }
  });

  const failures = pending
    .filter(platform => errorsBySlug.has(platform.slug))
    .map(platform => `${platform.name}: ${errorsBySlug.get(platform.slug)}`);
  const queued = platforms.filter(platform => submission.jobIds[platform.slug]);

  return {
    jobIds: failures.length > 0 ? [] : queued.map(platform => submission.jobIds[platform.slug]),
    failures,
    unconfirmed: pending
      .filter(platform => unconfirmedSlugs.has(platform.slug))
      .map(platform => platform.name),
    queued: queued.map(platform => platform.name),
    platformResults: platforms.map((platform): PlatformSubmissionResult => {
      const jobId = submission.jobIds[platform.slug];
      if (jobId) return { slug: platform.slug, name: platform.name, status: 'queued', jobId };
      return {
        slug: platform.slug,
        name: platform.name,
        status: unconfirmedSlugs.has(platform.slug) ? 'unconfirmed' : 'failed',
        error: errorsBySlug.get(platform.slug) ?? 'Not queued',
      };
    }),
  };
}

/** The message shown when some platforms failed, naming what is already queued. */
export function describeSubmissionFailure(result: SubmissionResult): string {
  const lines = [...result.failures];
  if (result.unconfirmed.length > 0) {
    lines.push(
      `No clear answer came back for ${result.unconfirmed.join(', ')}, so it may already be queued. Trying again won't post it twice.`
    );
  }
  if (result.queued.length > 0) {
    lines.push(`Already queued: ${result.queued.join(', ')}. Trying again only queues the rest.`);
  }
  return lines.join(' ');
}
