/**
 * One content submission across several platforms. It keeps the jobs already queued, so a
 * retry after a partial failure queues only the platforms that failed and never a second
 * copy of the ones that succeeded.
 */
export interface ContentSubmission {
  contentId: string;
  jobIds: Record<string, string>;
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

  const failures = results.flatMap((result, index) =>
    result.status === 'rejected'
      ? [
          `${pending[index].name}: ${
            result.reason instanceof Error ? result.reason.message : 'Failed to queue the post'
          }`,
        ]
      : []
  );
  const queued = platforms.filter(platform => submission.jobIds[platform.slug]);

  return {
    jobIds: failures.length > 0 ? [] : queued.map(platform => submission.jobIds[platform.slug]),
    failures,
    queued: queued.map(platform => platform.name),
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
