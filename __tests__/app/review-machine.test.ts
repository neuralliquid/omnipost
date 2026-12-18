import {
  initialReviewState,
  reviewReducer,
  type ReviewEvent,
  type ReviewState,
} from '@/app/(dashboard)/review/reviewMachine';

/** An event, or one built from the state at the moment the action started. */
type Step = ReviewEvent | ((state: ReviewState) => ReviewEvent);

function run(steps: Step[], start: ReviewState = initialReviewState): ReviewState {
  return steps.reduce<ReviewState>(
    (state, step) => reviewReducer(state, typeof step === 'function' ? step(state) : step),
    start
  );
}

const parsed: Step = state => ({ type: 'parsed', attempt: state.attempt, data: { title: 'P' } });
const summarized =
  (data: unknown = 'Short summary'): Step =>
  state => ({ type: 'summarized', attempt: state.attempt, data });
const imaged: Step = state => ({
  type: 'imageGenerated',
  attempt: state.attempt,
  data: { imageUrl: 'https://example.com/image.png' },
});
const failed =
  (step: ReviewState['step'], error: string): Step =>
  state => ({ type: 'failed', attempt: state.attempt, step, error });

const toApproving: Step[] = [parsed, summarized(), imaged];

function withoutAttempt(state: ReviewState): Partial<ReviewState> {
  const copy: Partial<ReviewState> = { ...state };
  delete copy.attempt;
  return copy;
}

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
    const withError = run([parsed, summarized(), failed('generating', 'Image service down')]);
    expect(withError.error).toBe('Image service down');

    expect(withoutAttempt(run([{ type: 'reset' }], withError))).toEqual(
      withoutAttempt(initialReviewState)
    );
  });

  test('an error belongs to its step and clears when the user moves on or goes back', () => {
    const withError = run([parsed, failed('summarizing', 'Summarizer timed out')]);
    expect(withError.error).toBe('Summarizer timed out');
    expect(run([summarized('ok')], withError).error).toBeNull();
    expect(run([{ type: 'back' }], withError).error).toBeNull();
    expect(run([{ type: 'dismissError' }], withError).error).toBeNull();
  });

  test('ignores results and errors that arrive after the user left that step', () => {
    const summarizing = run([parsed]);
    const startedAt = summarizing.attempt;
    const afterReset = run([{ type: 'reset' }], summarizing);

    // A summary that was still running when the user pressed Start Over.
    const late = run(
      [
        { type: 'summarized', attempt: startedAt, data: 'late' },
        { type: 'failed', attempt: startedAt, step: 'summarizing', error: 'late failure' },
      ],
      afterReset
    );
    expect(late).toEqual(afterReset);
  });

  test('a result from before Start Over is ignored even after a new parse reaches its step', () => {
    const summarizingA = run([parsed]);
    const startedAt = summarizingA.attempt;
    const summarizingB = run([{ type: 'reset' }, parsed], summarizingA);
    expect(summarizingB.step).toBe('summarizing');

    const afterLateA = reviewReducer(summarizingB, {
      type: 'summarized',
      attempt: startedAt,
      data: "A's summary",
    });
    expect(afterLateA).toEqual(summarizingB);
  });

  test('a result from before Back is ignored when the user returns to that step', () => {
    const generating = run([parsed, summarized()]);
    const startedAt = generating.attempt;
    const returned = run([{ type: 'back' }, summarized('New summary')], generating);
    expect(returned.step).toBe('generating');

    expect(
      reviewReducer(returned, { type: 'imageGenerated', attempt: startedAt, data: 'old image' })
    ).toEqual(returned);
  });

  test('a new parse starts a fresh review without earlier summaries or images', () => {
    const restarted = run([...toApproving, { type: 'reset' }, parsed]);
    expect(restarted.step).toBe('summarizing');
    expect(restarted.summary).toBeNull();
    expect(restarted.image).toBeNull();
  });
});
