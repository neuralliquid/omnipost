import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, jest, test } from '@jest/globals';

jest.mock('@/hooks/useGettingStarted', () => ({ useGettingStarted: () => ({ progress: null }) }));

import { GettingStartedView } from '@/components/onboarding/GettingStarted';
import { computeGettingStarted, type GettingStartedFacts } from '@/lib/onboarding/getting-started';

const FRESH: GettingStartedFacts = {
  connectedPlatforms: 0,
  contentCount: 0,
  approvedContentCount: 0,
  campaignCount: 0,
  seriesCount: 0,
  aiAvailable: false,
  pendingAdminSteps: 0,
};

function itemFor(title: RegExp): HTMLElement {
  return screen.getByRole('heading', { name: title }).closest('li') as HTMLElement;
}

describe('GettingStartedView', () => {
  test('renders "N of M done" and the panel title', () => {
    render(
      <GettingStartedView
        progress={computeGettingStarted({ ...FRESH, connectedPlatforms: 1, contentCount: 1 })}
      />
    );
    expect(screen.getByRole('heading', { name: 'Get started with OmniPost' })).toBeTruthy();
    expect(screen.getByText('2 of 5 done')).toBeTruthy();
  });

  test('marks the next item and links its CTA', () => {
    render(<GettingStartedView progress={computeGettingStarted(FRESH)} />);
    const connect = itemFor(/connect a platform/i);
    expect(within(connect).getByText('Do this next')).toBeTruthy();
    expect(within(connect).getByRole('link').getAttribute('href')).toBe('/settings/platforms');
    expect(screen.getAllByText('Do this next')).toHaveLength(1);
  });

  test('shows the CTA only for items that are not done', () => {
    render(
      <GettingStartedView progress={computeGettingStarted({ ...FRESH, connectedPlatforms: 2 })} />
    );
    const connect = itemFor(/connect a platform/i);
    expect(within(connect).getByText('Done')).toBeTruthy();
    expect(within(connect).queryByRole('link')).toBeNull();
    expect(within(itemFor(/write your first post/i)).getByRole('link')).toBeTruthy();
  });

  test('shows the optional AI item when not done, labelled optional', () => {
    render(<GettingStartedView progress={computeGettingStarted(FRESH)} />);
    const ai = itemFor(/turn on ai suggestions/i);
    expect(within(ai).getByText('(optional)')).toBeTruthy();
    expect(within(ai).getByRole('link').getAttribute('href')).toBe('/setup#ai-import');
    expect(within(ai).queryByText('Do this next')).toBeNull();
  });

  test('shows the connect note about waiting administrator steps', () => {
    render(
      <GettingStartedView progress={computeGettingStarted({ ...FRESH, pendingAdminSteps: 1 })} />
    );
    expect(screen.getByText(/1 setup step is waiting on an administrator/)).toBeTruthy();
  });

  test('an unknown item is labelled, not shown as done', () => {
    render(
      <GettingStartedView
        progress={computeGettingStarted({ ...FRESH, connectedPlatforms: null })}
      />
    );
    expect(within(itemFor(/connect a platform/i)).getByText('Could not check')).toBeTruthy();
  });

  test('complete shows the "You\'re set up" state, with the AI item if not done', () => {
    const done: GettingStartedFacts = {
      connectedPlatforms: 1,
      contentCount: 1,
      approvedContentCount: 1,
      campaignCount: 1,
      seriesCount: 1,
      aiAvailable: false,
      pendingAdminSteps: 0,
    };
    const { unmount } = render(<GettingStartedView progress={computeGettingStarted(done)} />);
    expect(screen.getByRole('heading', { name: /you.re set up/i })).toBeTruthy();
    expect(screen.queryByText(/of 5 done/)).toBeNull();
    expect(screen.getByRole('heading', { name: /turn on ai suggestions/i })).toBeTruthy();
    unmount();

    render(<GettingStartedView progress={computeGettingStarted({ ...done, aiAvailable: true })} />);
    expect(screen.getByRole('heading', { name: /you.re set up/i })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: /turn on ai suggestions/i })).toBeNull();
  });
});
