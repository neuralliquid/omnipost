import { describe, expect, jest, test } from '@jest/globals';
import {
  describeSubmissionFailure,
  queueRemainingPlatforms,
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
});
