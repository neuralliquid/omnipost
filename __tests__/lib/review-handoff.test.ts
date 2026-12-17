import {
  REVIEW_HANDOFF_KEY,
  buildReviewHandoff,
  reviewDataToText,
  saveReviewHandoff,
  takeReviewHandoff,
} from '@/lib/content/review-handoff';

describe('review hand-off', () => {
  afterEach(() => sessionStorage.clear());

  test('reads text out of string and object AI results', () => {
    expect(reviewDataToText('  plain text  ')).toBe('plain text');
    expect(reviewDataToText({ summary: 'from summary' })).toBe('from summary');
    expect(reviewDataToText({ other: 1 })).toBe('{"other":1}');
    expect(reviewDataToText(null)).toBe('');
  });

  test('builds a title from the first line and keeps the image URL', () => {
    const handoff = buildReviewHandoff(
      `${'A'.repeat(100)}\nSecond line`,
      { imageUrl: 'https://example.com/a.png' },
      new Date('2026-12-17T10:00:00.000Z')
    );
    expect(handoff.title).toHaveLength(80);
    expect(handoff.title.endsWith('...')).toBe(true);
    expect(handoff.body).toContain('Second line');
    expect(handoff.imageUrl).toBe('https://example.com/a.png');
    expect(handoff.createdAt).toBe('2026-12-17T10:00:00.000Z');
  });

  test('is taken once, so a reload does not apply it twice', () => {
    expect(saveReviewHandoff(buildReviewHandoff('Reviewed post', null))).toBe(true);

    expect(takeReviewHandoff()).toEqual(
      expect.objectContaining({ title: 'Reviewed post', body: 'Reviewed post' })
    );
    expect(takeReviewHandoff()).toBeNull();
  });

  test('refuses an empty hand-off and ignores a malformed stored one', () => {
    expect(saveReviewHandoff(buildReviewHandoff('', null))).toBe(false);

    sessionStorage.setItem(REVIEW_HANDOFF_KEY, '{not json');
    expect(takeReviewHandoff()).toBeNull();
  });
});
