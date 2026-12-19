/**
 * Platform Connections page: what clients see, and the return to onboarding.
 */
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import PlatformSettingsPage from '@/app/(dashboard)/settings/platforms/page';

const mockGet = jest.fn();
const mockReplace = jest.fn();
let mockSearch = new URLSearchParams();
let mockRole = 'user';

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: mockReplace }),
  useSearchParams: () => mockSearch,
}));
jest.mock('@/components/providers/AuthProvider', () => ({
  useAuth: () => ({
    isAuthenticated: true,
    isLoading: false,
    user: { id: 'u1', username: 'client', role: mockRole },
  }),
}));
jest.mock('@/hooks/useAnalytics', () => ({
  useAnalytics: () => ({ track: jest.fn() }),
}));
jest.mock('@/components/setup/PendingNotice', () => ({
  PendingNotice: () => <div>Still pending: platform setup</div>,
}));
jest.mock('@/lib/api-client', () => ({
  apiClient: { get: (...args: unknown[]) => mockGet(...args), post: jest.fn(), delete: jest.fn() },
}));

describe('Platform Connections page', () => {
  beforeEach(() => {
    mockGet.mockReset().mockResolvedValue({ connections: {}, capacity: {} });
    mockReplace.mockReset();
    mockSearch = new URLSearchParams();
    mockRole = 'user';
    sessionStorage.clear();
  });

  it('keeps setup notes and provider details away from clients', async () => {
    render(<PlatformSettingsPage />);

    expect(
      await screen.findByRole('heading', { name: 'Platform Connections' })
    ).toBeInTheDocument();
    expect(screen.queryByText('Still pending: platform setup')).not.toBeInTheDocument();
    expect(screen.queryByText('Test surface')).not.toBeInTheDocument();
    expect(screen.queryByText('Setup details (admin)')).not.toBeInTheDocument();
  });

  it('shows admins the setup notes, with provider details folded away', async () => {
    mockRole = 'admin';
    render(<PlatformSettingsPage />);

    expect(await screen.findByText('Still pending: platform setup')).toBeInTheDocument();
    expect(screen.getAllByText('Setup details (admin)').length).toBeGreaterThan(0);
  });

  it('sends a login started from onboarding back there with its outcome', async () => {
    sessionStorage.setItem('omnipost-connect-return', '/onboarding');
    mockSearch = new URLSearchParams('linkedinConnection=success');

    render(<PlatformSettingsPage />);

    await waitFor(() =>
      expect(mockReplace).toHaveBeenCalledWith('/onboarding?linkedinConnection=success')
    );
    expect(sessionStorage.getItem('omnipost-connect-return')).toBeNull();
  });

  it('keeps the return to onboarding under Strict Mode', async () => {
    sessionStorage.setItem('omnipost-connect-return', '/onboarding');
    mockSearch = new URLSearchParams('linkedinConnection=success');

    render(
      <React.StrictMode>
        <PlatformSettingsPage />
      </React.StrictMode>
    );

    await waitFor(() =>
      expect(mockReplace).toHaveBeenCalledWith('/onboarding?linkedinConnection=success')
    );
    expect(mockReplace).not.toHaveBeenCalledWith('/settings/platforms');
  });

  it('stays on Platform Connections for a login started there', async () => {
    mockSearch = new URLSearchParams('xConnection=success');

    render(<PlatformSettingsPage />);

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/settings/platforms'));
  });
});
