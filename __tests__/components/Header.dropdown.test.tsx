import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, jest, test } from '@jest/globals';

jest.mock('next/navigation', () => ({
  usePathname: () => '/content',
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

describe('Header dropdowns', () => {
  test('each dropdown has a toggle button that reports and flips aria-expanded', () => {
    render(<Header />);
    const toggles = screen
      .getAllByRole('button', { name: /menu$/i })
      .filter(
        button =>
          button.hasAttribute('aria-controls') &&
          button.getAttribute('aria-controls')?.startsWith('dropdown-')
      );
    expect(toggles.length).toBeGreaterThan(0);

    const toggle = toggles[0];
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  test('Escape closes an open dropdown and returns focus to its toggle', () => {
    render(<Header />);
    const toggle = screen
      .getAllByRole('button')
      .find(button => button.getAttribute('aria-controls')?.startsWith('dropdown-')) as HTMLElement;

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    fireEvent.keyDown(toggle, { key: 'Escape' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(toggle);
  });
});
