/**
 * CampaignForm Component Tests
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { CampaignForm } from '@/components/campaigns/CampaignForm';

jest.mock('@/hooks/useSeries', () => ({
  useSeries: () => ({ series: [] }),
}));

const mockGet = jest.fn();
jest.mock('@/lib/api-client', () => ({
  apiClient: { get: (...args: unknown[]) => mockGet(...args) },
}));

// The ui barrel pulls in ESM-only markdown modules; load only what the form uses.
jest.mock('@/components/ui', () => ({
  Button: jest.requireActual('@/components/ui/Button').default,
  FormField: jest.requireActual('@/components/ui/FormField').default,
}));

describe('CampaignForm', () => {
  // Left unanswered unless a test needs the platforms that depend on set-up.
  beforeEach(() => {
    mockGet.mockReset().mockReturnValue(new Promise(() => undefined));
  });

  it('offers a LinkedIn Page only where it is set up', async () => {
    const { unmount } = render(<CampaignForm onSubmit={jest.fn()} onCancel={jest.fn()} />);
    expect(screen.getByLabelText('Select platform: LinkedIn')).toBeInTheDocument();
    expect(screen.queryByLabelText('Select platform: LinkedIn Page')).not.toBeInTheDocument();
    unmount();

    mockGet.mockResolvedValue({ connections: { 'linkedin-page': { configured: true } } });
    render(<CampaignForm onSubmit={jest.fn()} onCancel={jest.fn()} />);
    expect(await screen.findByLabelText('Select platform: LinkedIn Page')).toBeInTheDocument();
  });

  it('renders every text field without passing children to an input', () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    render(<CampaignForm onSubmit={jest.fn()} onCancel={jest.fn()} />);

    expect(screen.getByLabelText(/Campaign Name/)).toBeInstanceOf(HTMLInputElement);
    expect(screen.getByLabelText('Tags')).toBeInstanceOf(HTMLInputElement);
    expect(screen.getByLabelText('Description')).toBeInstanceOf(HTMLTextAreaElement);
    expect(screen.getByLabelText('Landing page')).toHaveAttribute('type', 'url');
    expect(screen.getByLabelText('UTM campaign name')).toHaveAttribute('name', 'utmCampaign');
    expect(screen.getByRole('group', { name: /Target Platforms/ })).toBeInTheDocument();
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it('submits the tracking settings with the campaign', () => {
    const onSubmit = jest.fn();
    render(<CampaignForm onSubmit={onSubmit} onCancel={jest.fn()} />);

    fireEvent.change(screen.getByLabelText(/Campaign Name/), {
      target: { value: 'Spring launch' },
    });
    fireEvent.click(screen.getByLabelText('Select platform: X'));
    fireEvent.change(screen.getByLabelText('Landing page'), {
      target: { value: 'https://example.com/' },
    });
    fireEvent.change(screen.getByLabelText('UTM campaign name'), {
      target: { value: 'spring_launch' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Create Campaign|Save/ }));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Spring launch',
        platforms: ['twitter'],
        tracking: { landingUrl: 'https://example.com/', utmCampaign: 'spring_launch' },
      })
    );
  });

  it('shows the custom errors instead of browser validation', () => {
    const onSubmit = jest.fn();
    render(<CampaignForm onSubmit={onSubmit} onCancel={jest.fn()} />);

    fireEvent.change(screen.getByLabelText('Landing page'), {
      target: { value: 'http://example.com/' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Create Campaign|Save/ }));

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText('Campaign name is required')).toBeInTheDocument();
    expect(screen.getByText('Select at least one platform')).toBeInTheDocument();
    expect(
      screen.getByText('Enter the full landing page address, starting with https://')
    ).toBeInTheDocument();
  });
});
