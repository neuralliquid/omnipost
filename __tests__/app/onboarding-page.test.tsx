/**
 * Onboarding page tests
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import OnboardingPage from '@/app/onboarding/page';

const mockGet = jest.fn();
const mockPost = jest.fn();
const mockPush = jest.fn();
const mockReplace = jest.fn();

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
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
  apiClient: {
    get: (...args: unknown[]) => mockGet(...args),
    post: (...args: unknown[]) => mockPost(...args),
  },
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

  describe('connecting a platform', () => {
    const originalLocation = globalThis.location;
    const assign = jest.fn();

    beforeEach(() => {
      sessionStorage.clear();
      mockPost.mockReset();
      mockPush.mockReset();
      mockReplace.mockReset();
      assign.mockReset();
      Object.defineProperty(globalThis, 'location', {
        configurable: true,
        value: { ...originalLocation, search: '', assign },
      });
      mockGet.mockResolvedValue({ connections: {} });
    });

    afterEach(() => {
      Object.defineProperty(globalThis, 'location', {
        configurable: true,
        value: originalLocation,
      });
    });

    it("sends Connect straight to the platform's login and returns to onboarding", async () => {
      mockPost.mockResolvedValue({
        authorizationUrl: 'https://www.linkedin.com/oauth/v2/authorization?x=1',
      });

      render(<OnboardingPage />);
      fireEvent.click(await screen.findByRole('button', { name: 'Connect LinkedIn' }));

      await waitFor(() =>
        expect(assign).toHaveBeenCalledWith('https://www.linkedin.com/oauth/v2/authorization?x=1')
      );
      expect(mockPost).toHaveBeenCalledWith('/api/platforms/linkedin/connect');
      expect(mockPush).not.toHaveBeenCalledWith('/settings/platforms');
      expect(sessionStorage.getItem('omnipost-connect-return')).toBe('/onboarding');
    });

    it('lists TikTok and shows the account a platform is connected as', async () => {
      mockGet.mockResolvedValue({
        connections: {
          linkedin: {
            connected: true,
            configured: true,
            status: 'connected',
            username: 'Jo Smith',
          },
        },
      });

      render(<OnboardingPage />);

      expect(await screen.findByRole('button', { name: 'Connect TikTok' })).toBeEnabled();
      const linkedIn = screen.getByRole('button', { name: /LinkedIn/ });
      await waitFor(() => expect(linkedIn).toHaveTextContent('Connected as Jo Smith'));
      expect(linkedIn).toHaveAccessibleName('LinkedIn: connected');
      expect(
        screen.getByText('1 connected. You can add more any time under Settings.')
      ).toBeInTheDocument();
    });

    it('shows which login is opening and holds the other buttons meanwhile', async () => {
      mockPost.mockReturnValue(new Promise(() => undefined));

      render(<OnboardingPage />);
      fireEvent.click(await screen.findByRole('button', { name: 'Connect X' }));

      expect(await screen.findByText('Opening X…')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Connect LinkedIn' })).toBeDisabled();
    });

    it('frees the buttons again when the browser restores the page after a login', async () => {
      mockPost.mockReturnValue(new Promise(() => undefined));

      render(<OnboardingPage />);
      fireEvent.click(await screen.findByRole('button', { name: 'Connect X' }));
      expect(await screen.findByText('Opening X…')).toBeInTheDocument();

      const restored = new Event('pageshow') as PageTransitionEvent;
      Object.defineProperty(restored, 'persisted', { value: true });
      act(() => {
        globalThis.dispatchEvent(restored);
      });

      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Connect LinkedIn' })).toBeEnabled()
      );
      expect(screen.queryByText('Opening X…')).not.toBeInTheDocument();
    });

    it("doesn't offer Connect for a platform OmniPost has no app keys for", async () => {
      mockGet.mockResolvedValue({
        connections: { linkedin: { connected: false, configured: false, status: 'revoked' } },
      });

      render(<OnboardingPage />);

      const linkedIn = await screen.findByRole('button', { name: /LinkedIn/ });
      await waitFor(() => expect(linkedIn).toBeDisabled());
      expect(linkedIn).toHaveTextContent('Not available yet');
      expect(linkedIn).toHaveAccessibleName('LinkedIn: not available yet');
      expect(screen.getByRole('button', { name: 'Connect X' })).toBeEnabled();
    });

    it('says so when the login could not be started', async () => {
      mockPost.mockRejectedValue(new Error('boom'));

      render(<OnboardingPage />);
      fireEvent.click(await screen.findByRole('button', { name: 'Connect X' }));

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'X login could not be started. Please try again.'
      );
      expect(assign).not.toHaveBeenCalled();
    });

    it('ignores an outcome value that is not a known one', async () => {
      Object.defineProperty(globalThis, 'location', {
        configurable: true,
        value: { ...originalLocation, search: '?linkedinConnection=__proto__', assign },
      });

      render(<OnboardingPage />);

      await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/onboarding'));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('shows a cancelled login when the platform sends the user back', async () => {
      Object.defineProperty(globalThis, 'location', {
        configurable: true,
        value: { ...originalLocation, search: '?linkedinConnection=denied', assign },
      });

      render(<OnboardingPage />);

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'LinkedIn authorization was cancelled.'
      );
      expect(mockReplace).toHaveBeenCalledWith('/onboarding');
    });
  });

  it('goes back from the draft step to connect an account', async () => {
    mockGet.mockResolvedValue({ connections: {} });

    render(<OnboardingPage />);

    expect(
      await screen.findByText('Connect an account first to choose where this draft goes.')
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Connect an account' }));
    expect(await screen.findByRole('heading', { name: 'Where do you post?' })).toBeInTheDocument();
  });
});
