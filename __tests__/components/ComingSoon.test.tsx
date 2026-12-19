import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, test } from '@jest/globals';
import { ComingSoonBadge, ComingSoonPanel } from '@/components/ui/ComingSoonBadge';

describe('ComingSoon components', () => {
  test('the badge says "Coming soon" in text and accepts a className', () => {
    render(<ComingSoonBadge className="extra" />);
    const badge = screen.getByText('Coming soon');
    expect(badge.className).toContain('extra');
  });

  test('the panel shows the badge text, title, reason and children', () => {
    render(
      <ComingSoonPanel title="Tasks" reason="Not switched on yet.">
        <a href="/dashboard">Back</a>
      </ComingSoonPanel>
    );
    expect(screen.getByText('Coming soon')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Tasks' })).toBeTruthy();
    expect(screen.getByText('Not switched on yet.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Tasks' })).toBeTruthy();
  });
});
