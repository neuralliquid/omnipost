import { useEffect, useRef, type RefObject } from 'react';

/**
 * Moves focus to the new step's heading when `step` changes.
 *
 * Steps that replace each other on one page remove or change the button that was just pressed, so
 * a screen reader says nothing and keyboard focus can drop back to the top of the document. Put the
 * returned ref on the element that holds the current step. The first render never takes focus.
 */
export function useStepFocus<T extends HTMLElement = HTMLDivElement>(step: unknown): RefObject<T> {
  const ref = useRef<T>(null);
  const previousStep = useRef(step);

  useEffect(() => {
    if (Object.is(previousStep.current, step)) return;
    previousStep.current = step;
    const heading = ref.current?.querySelector<HTMLElement>('h1, h2');
    if (!heading) return;
    heading.tabIndex = -1;
    heading.focus();
  }, [step]);

  return ref;
}
