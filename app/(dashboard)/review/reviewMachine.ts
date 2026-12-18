/**
 * Review workflow step machine.
 *
 * Steps only move forward when the action for the current step succeeds, so going Back or
 * starting over never bounces forward again on an old result. Each error belongs to the step
 * that produced it and is cleared when the user moves on, goes back or starts over.
 *
 * Every move (forward, Back, Start Over) starts a new attempt. An action's result carries the
 * attempt it started in and is ignored if the user has moved since, even if they have come
 * back to the same step (for example Start Over and a new parse while an old summary runs).
 */

import type { ReviewStep } from '@/hooks/useReviewProcess';

export interface ReviewState {
  step: ReviewStep;
  parsed: unknown;
  summary: unknown;
  image: unknown;
  error: string | null;
  /** Increases on every move; results from an earlier attempt are ignored. */
  attempt: number;
}

export type ReviewEvent =
  | { type: 'parsed'; attempt: number; data: unknown }
  | { type: 'summarized'; attempt: number; data: unknown }
  | { type: 'imageGenerated'; attempt: number; data: unknown }
  | { type: 'failed'; attempt: number; step: ReviewStep; error: string }
  | { type: 'back' }
  | { type: 'reset' }
  | { type: 'dismissError' };

export const initialReviewState: ReviewState = {
  step: 'input',
  parsed: null,
  summary: null,
  image: null,
  error: null,
  attempt: 0,
};

const PREVIOUS_STEP: Partial<Record<ReviewStep, ReviewStep>> = {
  summarizing: 'input',
  generating: 'summarizing',
  approving: 'generating',
};

export function reviewReducer(state: ReviewState, event: ReviewEvent): ReviewState {
  switch (event.type) {
    case 'parsed':
      if (state.step !== 'input' || event.attempt !== state.attempt) return state;
      // A new parse starts a new review: later results belong to the old content.
      return {
        ...initialReviewState,
        step: 'summarizing',
        parsed: event.data,
        attempt: state.attempt + 1,
      };
    case 'summarized':
      if (state.step !== 'summarizing' || event.attempt !== state.attempt) return state;
      return {
        ...state,
        step: 'generating',
        summary: event.data,
        image: null,
        error: null,
        attempt: state.attempt + 1,
      };
    case 'imageGenerated':
      if (state.step !== 'generating' || event.attempt !== state.attempt) return state;
      return {
        ...state,
        step: 'approving',
        image: event.data,
        error: null,
        attempt: state.attempt + 1,
      };
    case 'failed':
      if (state.step !== event.step || event.attempt !== state.attempt) return state;
      return { ...state, error: event.error };
    case 'back': {
      const previous = PREVIOUS_STEP[state.step];
      return previous
        ? { ...state, step: previous, error: null, attempt: state.attempt + 1 }
        : state;
    }
    case 'reset':
      return { ...initialReviewState, attempt: state.attempt + 1 };
    case 'dismissError':
      return state.error === null ? state : { ...state, error: null };
    default:
      return state;
  }
}
