/**
 * Accessibility checks for the shared Dialog, ConfirmDialog and ErrorBanner.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { checkAccessibility, toHaveNoViolations } from './a11y-setup';
import { Dialog } from '@/components/ui/Dialog';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ErrorBanner } from '@/components/ui/ErrorBanner';

expect.extend(toHaveNoViolations);

describe('Shared UI primitives accessibility', () => {
  afterEach(() => {
    document.body.style.overflow = '';
  });

  it('ErrorBanner with retry and dismiss has no violations', async () => {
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

  it('Dialog with a form has no violations', async () => {
    const { container } = render(
      <Dialog
        open
        onClose={() => undefined}
        title="Create task"
        description="Add a task to the board."
        footer={<button type="button">Create</button>}
      >
        <label htmlFor="a11y-title">Title</label>
        <input id="a11y-title" />
      </Dialog>
    );
    expect(await checkAccessibility(container)).toHaveNoViolations();
  });

  it('ConfirmDialog has no violations', async () => {
    const { container } = render(
      <ConfirmDialog
        open
        title="Delete this lead?"
        description="This can't be undone."
        confirmLabel="Delete"
        tone="danger"
        onConfirm={() => undefined}
        onClose={() => undefined}
      />
    );
    expect(await checkAccessibility(container)).toHaveNoViolations();
  });
});
