/**
 * Onboarding page tests
 */
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import OnboardingPage from '@/app/onboarding/page';

const mockGet = jest.fn();

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn() }),
}));
jest.mock('@/components/providers/AuthProvider', () => ({
  useAuth: () => ({ isAuthenticated: true, isLoading: false }),
}));
jest.mock('@/components/ui/Header', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/hooks/useAnalytics', () => ({
  useAnalytics: () => ({ trackOnboardingStep: jest.fn() }),
}));
jest.mock('@/lib/api-client', () => ({
  apiClient: { get: (...args: unknown[]) => mockGet(...args) },
}));

const ready = { connected: true, configured: true, status: 'connected' };

describe('Onboarding page', () => {
  beforeEach(() => {
    mockGet.mockReset();
    sessionStorage.setItem(
      'onboarding-progress',
      JSON.stringify({
        step: 2,
        postContent: 'Hello',
        selectedPlatforms: ['twitter', 'linkedin', 'facebook'],
      })
    );
  });

  afterEach(() => sessionStorage.clear());

  it('keeps every restored platform choice that is ready to publish', async () => {
    mockGet.mockResolvedValue({ connections: { twitter: ready, linkedin: ready } });

    render(<OnboardingPage />);

    const linkedIn = await screen.findByRole('checkbox', { name: 'LinkedIn' });
    await waitFor(() => expect(linkedIn).toBeChecked());
    expect(screen.getByRole('checkbox', { name: 'X' })).toBeChecked();
    expect(screen.queryByRole('checkbox', { name: 'Facebook' })).not.toBeInTheDocument();
  });

  it('drops a restored choice whose platform is not ready', async () => {
    mockGet.mockResolvedValue({
      connections: { twitter: ready, linkedin: { ...ready, status: 'expired' } },
    });

    render(<OnboardingPage />);

    const x = await screen.findByRole('checkbox', { name: 'X' });
    await waitFor(() => expect(x).toBeChecked());
    expect(screen.queryByRole('checkbox', { name: 'LinkedIn' })).not.toBeInTheDocument();
  });
});
