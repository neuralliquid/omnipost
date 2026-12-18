import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, jest, test } from '@jest/globals';

jest.mock('next/navigation', () => ({
  usePathname: () => '/dashboard',
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
}));
jest.mock('../../components/providers/AuthProvider', () => ({
  useAuth: () => ({ user: null, isAuthenticated: false, logout: jest.fn() }),
}));
jest.mock('../../components/ui/CommandPalette', () => ({
  __esModule: true,
  default: () => null,
}));

// jsdom has no matchMedia; the header reads the colour-scheme preference on mount.
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    onchange: null,
    dispatchEvent: () => false,
  }),
});

const Header = require('../../components/ui/Header').default as React.ComponentType;

describe('Header coming-soon markers', () => {
  test('shows a "Coming soon" badge next to the Tasks link', () => {
    render(<Header />);
    const tasks = screen
      .getAllByRole('link')
      .find(link => link.getAttribute('href') === '/tasks') as HTMLElement;
    expect(tasks).toBeDefined();
    expect(within(tasks).getByText('Coming soon')).toBeTruthy();
  });

  test('does not badge a finished page such as the dashboard', () => {
    render(<Header />);
    const dashboard = screen
      .getAllByRole('link')
      .find(link => link.getAttribute('href') === '/dashboard') as HTMLElement;
    expect(dashboard).toBeDefined();
    expect(within(dashboard).queryByText('Coming soon')).toBeNull();
  });
});
