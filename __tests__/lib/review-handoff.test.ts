import {
  REVIEW_HANDOFF_KEY,
  REVIEW_HANDOFF_MAX_AGE_MS,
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
      'user-1',
      new Date('2026-12-17T10:00:00.000Z')
    );
    expect(handoff.title).toHaveLength(80);
    expect(handoff.title.endsWith('...')).toBe(true);
    expect(handoff.body).toContain('Second line');
    expect(handoff.imageUrl).toBe('https://example.com/a.png');
    expect(handoff.createdAt).toBe('2026-12-17T10:00:00.000Z');
    expect(handoff.ownerId).toBe('user-1');
  });

  test('is taken once, so a reload does not apply it twice', () => {
    expect(saveReviewHandoff(buildReviewHandoff('Reviewed post', null, 'user-1'))).toBe(true);

    expect(takeReviewHandoff('user-1')).toEqual(
      expect.objectContaining({ title: 'Reviewed post', body: 'Reviewed post' })
    );
    expect(takeReviewHandoff('user-1')).toBeNull();
  });

  test('refuses an empty hand-off and ignores a malformed stored one', () => {
    expect(saveReviewHandoff(buildReviewHandoff('', null, 'user-1'))).toBe(false);
    expect(saveReviewHandoff(buildReviewHandoff('Text', null, ''))).toBe(false);

    sessionStorage.setItem(REVIEW_HANDOFF_KEY, '{not json');
    expect(takeReviewHandoff('user-1')).toBeNull();
  });

  test("never gives one account's reviewed text to another account in the same tab", () => {
    saveReviewHandoff(buildReviewHandoff('Private review', null, 'user-1'));

    expect(takeReviewHandoff('user-2')).toBeNull();
    expect(sessionStorage.getItem(REVIEW_HANDOFF_KEY)).toBeNull();

    saveReviewHandoff(buildReviewHandoff('Private review', null, 'user-1'));
    expect(takeReviewHandoff(null)).toBeNull();
    expect(sessionStorage.getItem(REVIEW_HANDOFF_KEY)).toBeNull();
  });

  test('drops a hand-off that was left behind for too long', () => {
    const createdAt = new Date('2026-12-17T10:00:00.000Z');
    saveReviewHandoff(buildReviewHandoff('Old review', null, 'user-1', createdAt));

    const later = new Date(createdAt.getTime() + REVIEW_HANDOFF_MAX_AGE_MS + 1);
    expect(takeReviewHandoff('user-1', later)).toBeNull();

    saveReviewHandoff(buildReviewHandoff('Fresh review', null, 'user-1', createdAt));
    const soon = new Date(createdAt.getTime() + 60_000);
    expect(takeReviewHandoff('user-1', soon)?.body).toBe('Fresh review');
  });
});
