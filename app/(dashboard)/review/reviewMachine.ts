/**
 * Review workflow step machine.
 *
 * Steps only move forward when the action for the current step succeeds, so going Back or
 * starting over never bounces forward again on an old result. Each error belongs to the step
 * that produced it and is cleared when the user moves on, goes back or starts over. Results
 * that arrive after the user has left their step (for example after Start Over) are ignored.
 */

import type { ReviewStep } from '@/hooks/useReviewProcess';

export interface ReviewState {
  step: ReviewStep;
  parsed: unknown;
  summary: unknown;
  image: unknown;
  error: string | null;
}

export type ReviewEvent =
  | { type: 'parsed'; data: unknown }
  | { type: 'summarized'; data: unknown }
  | { type: 'imageGenerated'; data: unknown }
  | { type: 'failed'; step: ReviewStep; error: string }
  | { type: 'back' }
  | { type: 'reset' }
  | { type: 'dismissError' };

export const initialReviewState: ReviewState = {
  step: 'input',
  parsed: null,
  summary: null,
  image: null,
  error: null,
};

const PREVIOUS_STEP: Partial<Record<ReviewStep, ReviewStep>> = {
  summarizing: 'input',
  generating: 'summarizing',
  approving: 'generating',
};

export function reviewReducer(state: ReviewState, event: ReviewEvent): ReviewState {
  switch (event.type) {
    case 'parsed':
      if (state.step !== 'input') return state;
      // A new parse starts a new review: later results belong to the old content.
      return { ...initialReviewState, step: 'summarizing', parsed: event.data };
    case 'summarized':
      if (state.step !== 'summarizing') return state;
      return { ...state, step: 'generating', summary: event.data, image: null, error: null };
    case 'imageGenerated':
      if (state.step !== 'generating') return state;
      return { ...state, step: 'approving', image: event.data, error: null };
    case 'failed':
      if (state.step !== event.step) return state;
      return { ...state, error: event.error };
    case 'back': {
      const previous = PREVIOUS_STEP[state.step];
      return previous ? { ...state, step: previous, error: null } : state;
    }
    case 'reset':
      return initialReviewState;
    case 'dismissError':
      return state.error === null ? state : { ...state, error: null };
    default:
      return state;
  }
}
