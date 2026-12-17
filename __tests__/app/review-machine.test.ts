import {
  initialReviewState,
  reviewReducer,
  type ReviewEvent,
  type ReviewState,
} from '@/app/(dashboard)/review/reviewMachine';

function run(events: ReviewEvent[], start: ReviewState = initialReviewState): ReviewState {
  return events.reduce(reviewReducer, start);
}

const toApproving: ReviewEvent[] = [
  { type: 'parsed', data: { title: 'Parsed' } },
  { type: 'summarized', data: 'Short summary' },
  { type: 'imageGenerated', data: { imageUrl: 'https://example.com/image.png' } },
];

describe('reviewReducer', () => {
  test('moves forward one step per successful action', () => {
    expect(run(toApproving).step).toBe('approving');
  });

  test('Back stays on the earlier step instead of bouncing forward on the old result', () => {
    const back = run([...toApproving, { type: 'back' }]);
    expect(back.step).toBe('generating');
    // Nothing else happens until the user acts again.
    expect(reviewReducer(back, { type: 'dismissError' }).step).toBe('generating');

    const backTwice = run([{ type: 'back' }], back);
    expect(backTwice.step).toBe('summarizing');
    expect(backTwice.summary).toBe('Short summary');
  });

  test('Start Over returns to input and clears every result and error', () => {
    const failed = run([
      ...toApproving.slice(0, 2),
      { type: 'failed', step: 'generating', error: 'Image service down' },
    ]);
    expect(failed.error).toBe('Image service down');

    expect(run([{ type: 'reset' }], failed)).toEqual(initialReviewState);
  });

  test('an error belongs to its step and clears when the user moves on or goes back', () => {
    const failed = run([
      toApproving[0],
      { type: 'failed', step: 'summarizing', error: 'Summarizer timed out' },
    ]);
    expect(failed.error).toBe('Summarizer timed out');
    expect(run([{ type: 'summarized', data: 'ok' }], failed).error).toBeNull();
    expect(run([{ type: 'back' }], failed).error).toBeNull();
    expect(run([{ type: 'dismissError' }], failed).error).toBeNull();
  });

  test('ignores results and errors that arrive after the user left that step', () => {
    const afterReset = run([toApproving[0], { type: 'reset' }]);
    // A summary that was still running when the user pressed Start Over.
    expect(run([{ type: 'summarized', data: 'late' }], afterReset)).toEqual(initialReviewState);
    expect(
      run([{ type: 'failed', step: 'summarizing', error: 'late failure' }], afterReset).error
    ).toBeNull();
  });

  test('a new parse starts a fresh review without earlier summaries or images', () => {
    const restarted = run([...toApproving, { type: 'reset' }, toApproving[0]]);
    expect(restarted.step).toBe('summarizing');
    expect(restarted.summary).toBeNull();
    expect(restarted.image).toBeNull();
  });
});
