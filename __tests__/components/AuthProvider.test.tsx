import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const mockGetSession = jest.fn<() => Promise<unknown>>();
const mockLogout = jest.fn<() => Promise<unknown>>();
const mockLeave = jest.fn();
const mockPush = jest.fn();

jest.mock('@/lib/api-client', () => ({
  apiClient: { getSession: () => mockGetSession(), logout: () => mockLogout() },
}));
jest.mock('@/lib/auth/leave-app', () => ({ leaveAppFor: (url: string) => mockLeave(url) }));
jest.mock('@/lib/storage/token-storage', () => ({
  tokenStorage: { getToken: () => null, removeToken: jest.fn() },
}));
jest.mock('next/navigation', () => ({
  usePathname: () => '/dashboard',
  useRouter: () => ({ push: mockPush, replace: jest.fn() }),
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
  }),
});

const { AuthProvider } = require('../../components/providers/AuthProvider') as {
  AuthProvider: React.ComponentType<{ children: React.ReactNode }>;
};
const Header = require('../../components/ui/Header').default as React.ComponentType;

function renderHeader() {
  render(
    <AuthProvider>
      <Header />
    </AuthProvider>
  );
}

const account = { id: 'u1', username: 'sam-0123456789', role: 'user', email: 'sam@example.test' };

describe('the signed-in account in the header', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetSession.mockResolvedValue({ authenticated: true, user: account });
  });

  test('shows the email, not the generated username', async () => {
    renderHeader();
    expect(await screen.findByRole('button', { name: 'Logout (sam@example.test)' })).toBeTruthy();
    expect(screen.queryByText(/sam-0123456789/)).toBeNull();
  });

  test('falls back to the username when there is no email', async () => {
    mockGetSession.mockResolvedValue({ authenticated: true, user: { ...account, email: null } });
    renderHeader();
    expect(await screen.findByRole('button', { name: 'Logout (sam-0123456789)' })).toBeTruthy();
  });

  test('Logout also ends the session at the identity provider', async () => {
    mockLogout.mockResolvedValue({
      message: 'ok',
      signOutUrl: 'https://identity.example.test/end',
    });
    renderHeader();
    fireEvent.click(await screen.findByRole('button', { name: /^Logout/ }));

    await waitFor(() =>
      expect(mockLeave).toHaveBeenCalledWith('https://identity.example.test/end')
    );
    // Another navigation here could cancel the one to the provider.
    expect(mockPush).not.toHaveBeenCalled();
  });

  test('Logout goes to the home page when there is no provider session to end', async () => {
    mockLogout.mockResolvedValue({ message: 'ok' });
    renderHeader();
    fireEvent.click(await screen.findByRole('button', { name: /^Logout/ }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/'));
    expect(mockLeave).not.toHaveBeenCalled();
    expect(await screen.findByRole('link', { name: 'Login' })).toBeTruthy();
  });
});
