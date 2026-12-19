import { describe, expect, jest, test } from '@jest/globals';
import {
  describeSubmissionFailure,
  queueRemainingPlatforms,
  resolveSubmissionHashtags,
  resolveSubmissionTime,
  SchedulerRejectedError,
  submissionIdempotencyKey,
  type ContentSubmission,
  type SubmissionPlatform,
} from '../../lib/content/submission';

const platforms: SubmissionPlatform[] = [
  { slug: 'twitter', name: 'X' },
  { slug: 'linkedin', name: 'LinkedIn' },
];

describe('queueRemainingPlatforms', () => {
  test('a retry after a partial failure queues only the platform that failed', async () => {
    const submission: ContentSubmission = { contentId: 'content-1', jobIds: {} };
    const queueOne = jest.fn(async (platform: SubmissionPlatform) => {
      if (platform.slug === 'linkedin') throw new Error('LinkedIn is not connected');
      return `job-${platform.slug}`;
    });

    const first = await queueRemainingPlatforms(submission, platforms, queueOne);
    expect(first.failures).toEqual(['LinkedIn: LinkedIn is not connected']);
    expect(first.queued).toEqual(['X']);
    expect(first.jobIds).toEqual([]);
    expect(describeSubmissionFailure(first)).toContain('Already queued: X.');

    queueOne.mockImplementation(async platform => `job-${platform.slug}`);
    queueOne.mockClear();
    const second = await queueRemainingPlatforms(submission, platforms, queueOne);

    expect(queueOne).toHaveBeenCalledTimes(1);
    expect(queueOne.mock.calls[0][0].slug).toBe('linkedin');
    expect(second.failures).toEqual([]);
    expect(second.jobIds).toEqual(['job-twitter', 'job-linkedin']);
  });

  test('returns every job id when all platforms queue on the first try', async () => {
    const submission: ContentSubmission = { contentId: 'content-2', jobIds: {} };
    const result = await queueRemainingPlatforms(
      submission,
      platforms,
      async platform => `job-${platform.slug}`
    );
    expect(result.jobIds).toEqual(['job-twitter', 'job-linkedin']);
    expect(describeSubmissionFailure(result)).toBe(
      'Already queued: X, LinkedIn. Trying again only queues the rest.'
    );
  });

  test('reports each platform outcome in order, with the reason for each failure', async () => {
    const submission: ContentSubmission = { contentId: 'content-3', jobIds: {} };
    const result = await queueRemainingPlatforms(submission, platforms, async platform => {
      if (platform.slug === 'twitter') throw new SchedulerRejectedError('X rejected the post');
      return `job-${platform.slug}`;
    });

    expect(result.platformResults).toEqual([
      { slug: 'twitter', name: 'X', status: 'failed', error: 'X rejected the post' },
      { slug: 'linkedin', name: 'LinkedIn', status: 'queued', jobId: 'job-linkedin' },
    ]);
    expect(result.unconfirmed).toEqual([]);
  });

  test('says a platform may be queued when no clear answer came back, not that it failed', async () => {
    const submission: ContentSubmission = { contentId: 'content-5', jobIds: {} };
    const result = await queueRemainingPlatforms(submission, platforms, async platform => {
      if (platform.slug === 'linkedin') throw new TypeError('Failed to fetch');
      return `job-${platform.slug}`;
    });

    expect(result.platformResults[1]).toEqual({
      slug: 'linkedin',
      name: 'LinkedIn',
      status: 'unconfirmed',
      error: 'Failed to fetch',
    });
    expect(result.unconfirmed).toEqual(['LinkedIn']);
    expect(describeSubmissionFailure(result)).toContain(
      "No clear answer came back for LinkedIn, so it may already be queued. Trying again won't post it twice."
    );
  });
});

describe('submissionIdempotencyKey', () => {
  test('is stable per content and platform and fits the scheduler key limits', () => {
    const key = submissionIdempotencyKey('content_1_abc', 'linkedin');
    expect(key).toBe(submissionIdempotencyKey('content_1_abc', 'linkedin'));
    expect(key).not.toBe(submissionIdempotencyKey('content_1_abc', 'twitter'));
    expect(key.length).toBeGreaterThanOrEqual(8);
    expect(key.length).toBeLessThanOrEqual(200);
  });
});

describe('resolveSubmissionTime', () => {
  test('reuses the first "publish now" time on retries so the request stays identical', () => {
    const submission: ContentSubmission = { contentId: 'content-4', jobIds: {} };
    const first = resolveSubmissionTime(
      submission,
      'now',
      '',
      new Date('2026-12-17T10:00:00.000Z')
    );
    const retry = resolveSubmissionTime(
      submission,
      'now',
      '',
      new Date('2026-12-17T10:05:00.000Z')
    );
    expect(retry).toBe(first);
  });

  test('uses the new time when the user changes what they asked for', () => {
    const submission: ContentSubmission = { contentId: 'content-5', jobIds: {} };
    resolveSubmissionTime(submission, 'now', '', new Date('2026-12-17T10:00:00.000Z'));
    const scheduled = resolveSubmissionTime(submission, 'schedule', '2026-12-20T09:00');
    expect(scheduled).toBe(new Date('2026-12-20T09:00').toISOString());
  });
});

describe('resolveSubmissionHashtags', () => {
  test('replays the first payload even if normalisation would now produce something else', () => {
    const submission: ContentSubmission = { contentId: 'c', jobIds: {} };
    const first = resolveSubmissionHashtags(submission, 'twitter', () => ['launch']);
    const retry = resolveSubmissionHashtags(submission, 'twitter', () => ['#launch']);
    expect(first).toEqual(['launch']);
    expect(retry).toEqual(['launch']);
  });

  test('freezes each platform on its own and survives a save and restore', () => {
    const submission: ContentSubmission = { contentId: 'c', jobIds: {} };
    resolveSubmissionHashtags(submission, 'twitter', () => ['#a']);
    const restored = JSON.parse(JSON.stringify(submission)) as ContentSubmission;
    expect(resolveSubmissionHashtags(restored, 'twitter', () => ['#changed'])).toEqual(['#a']);
    expect(resolveSubmissionHashtags(restored, 'linkedin', () => ['#b'])).toEqual(['#b']);
  });

  test('freezes an empty list too, so a retry cannot start sending hashtags', () => {
    const submission: ContentSubmission = { contentId: 'c', jobIds: {} };
    resolveSubmissionHashtags(submission, 'twitter', () => []);
    expect(resolveSubmissionHashtags(submission, 'twitter', () => ['#late'])).toEqual([]);
  });
});
