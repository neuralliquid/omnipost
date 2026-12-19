import React from 'react';
import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import type { SetupStepView } from '@/lib/setup/steps';

let mockSteps: SetupStepView[] = [];
jest.mock('@/hooks/useSetupSteps', () => ({
  useSetupSteps: () => ({ steps: mockSteps, isLoading: false, error: null, refresh: jest.fn() }),
}));

const SetupPage = (
  require('@/app/(dashboard)/setup/page') as typeof import('@/app/(dashboard)/setup/page')
).default;

function step(
  id: string,
  owner: 'admin' | 'member',
  status: SetupStepView['status']
): SetupStepView {
  return {
    id: id as SetupStepView['id'],
    title: `Title ${id}`,
    owner,
    why: `Why ${id}`,
    steps: [`Do ${id}`],
    features: [],
    status,
  };
}

describe('Setup page grouping', () => {
  beforeEach(() => {
    mockSteps = [
      step('linkedin-connect', 'member', 'pending'),
      step('ai-import', 'admin', 'pending'),
      step('meta-app', 'admin', 'pending'),
      step('media-storage', 'admin', 'done'),
    ];
    window.location.hash = '';
    window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      cb(0);
      return 0;
    }) as typeof window.requestAnimationFrame;
    Element.prototype.scrollIntoView = jest.fn();
  });

  afterEach(() => {
    window.location.hash = '';
  });

  test('shows the "Do these yourself" group with only member steps', () => {
    render(<SetupPage />);
    expect(screen.getByRole('heading', { name: 'Do these yourself (1)' })).toBeTruthy();
    expect(screen.getByText('Title linkedin-connect')).toBeTruthy();
  });

  test('admin steps sit inside a <details> that is closed by default', () => {
    const { container } = render(<SetupPage />);
    const details = container.querySelector('details') as HTMLDetailsElement;
    expect(details).not.toBeNull();
    expect(details.open).toBe(false);
    expect(details.textContent).toContain('Ask your administrator (2)');
    expect(details.textContent).toContain('Title ai-import');
    expect(details.textContent).toContain('Title meta-app');
    // Member and done steps are not inside the collapsed group.
    expect(details.textContent).not.toContain('Title linkedin-connect');
    expect(details.textContent).not.toContain('Title media-storage');
  });

  test('finished steps are listed under "Done"', () => {
    render(<SetupPage />);
    expect(screen.getByRole('heading', { name: 'Done' })).toBeTruthy();
  });

  test('#ai-import (an admin step) opens the details', () => {
    window.location.hash = '#ai-import';
    const { container } = render(<SetupPage />);
    expect((container.querySelector('details') as HTMLDetailsElement).open).toBe(true);
  });

  test('a hash for a member step leaves the admin details closed', () => {
    window.location.hash = '#linkedin-connect';
    const { container } = render(<SetupPage />);
    expect((container.querySelector('details') as HTMLDetailsElement).open).toBe(false);
  });

  test('omits the details when no admin step is pending', () => {
    mockSteps = [step('linkedin-connect', 'member', 'pending')];
    const { container } = render(<SetupPage />);
    expect(container.querySelector('details')).toBeNull();
  });
});
