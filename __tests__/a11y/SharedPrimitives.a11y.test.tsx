/**
 * Accessibility checks for the shared ErrorBanner.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { checkAccessibility, toHaveNoViolations } from './a11y-setup';
import { ErrorBanner } from '@/components/ui/ErrorBanner';

expect.extend(toHaveNoViolations);

describe('ErrorBanner accessibility', () => {
  it('has no violations with a title, retry and dismiss', async () => {
    const { container } = render(
      <ErrorBanner
        title="Could not load tasks"
        message="The task service did not answer."
        onRetry={() => undefined}
        onDismiss={() => undefined}
      />
    );
    expect(await checkAccessibility(container)).toHaveNoViolations();
  });

  it('has no violations as a warning', async () => {
    const { container } = render(
      <ErrorBanner variant="warning" message="These tasks may be out of date." />
    );
    expect(await checkAccessibility(container)).toHaveNoViolations();
  });
});
