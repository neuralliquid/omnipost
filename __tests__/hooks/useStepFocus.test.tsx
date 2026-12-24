import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { useStepFocus } from '@/hooks/useStepFocus';

function Steps({ step, note }: { readonly step: number; readonly note?: string }) {
  const ref = useStepFocus(step);
  return (
    <div ref={ref}>
      <h2>Step {step}</h2>
      <p>{note}</p>
    </div>
  );
}

describe('useStepFocus', () => {
  test('leaves focus alone when the page first shows', () => {
    render(<Steps step={1} />);
    expect(document.body).toHaveFocus();
  });

  test("moves focus to the new step's heading", () => {
    const { rerender } = render(<Steps step={1} />);
    rerender(<Steps step={2} />);
    expect(screen.getByRole('heading', { name: 'Step 2' })).toHaveFocus();
  });

  test('does not take focus back when something else on the step changes', () => {
    const { rerender } = render(<Steps step={1} />);
    rerender(<Steps step={2} />);
    (document.activeElement as HTMLElement).blur();
    rerender(<Steps step={2} note="Saved" />);
    expect(document.body).toHaveFocus();
  });
});
