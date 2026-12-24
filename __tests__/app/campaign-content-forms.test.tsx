/**
 * The add and edit content forms on a campaign. They used to nest a control inside FormField,
 * which put children on an <input>: React throws on that, so opening either form broke the page.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import CampaignDetail from '@/app/(dashboard)/campaigns/[id]/CampaignDetail';

const mockAddContent = jest.fn();
const mockUpdateContent = jest.fn();
const mockCampaign = {
  id: 'c1',
  name: 'Spring launch',
  description: '',
  status: 'draft',
  platforms: [],
  contentItems: [
    { id: 'item-1', title: 'Teaser', body: 'Coming soon', type: 'thread', adaptations: [] },
  ],
  seriesIds: [],
  tags: [],
  schedule: { timezone: 'UTC' },
  metrics: { totalEngagement: 0 },
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
};
const mockGetCampaign = () => mockCampaign;

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@/hooks/useCampaign', () => ({
  useCampaign: () => ({
    getCampaign: mockGetCampaign,
    addContent: mockAddContent,
    updateContent: mockUpdateContent,
    isLoading: false,
    error: null,
  }),
}));
jest.mock('@/hooks/useSeries', () => ({ useSeries: () => ({ series: [] }) }));
jest.mock('@/components/providers/AuthProvider', () => ({
  useAuth: () => ({ isAuthenticated: true }),
}));
jest.mock('@/components/campaigns', () => ({
  CampaignForm: () => null,
  CampaignSaveStatus: () => null,
}));
jest.mock('@/components/campaigns/CampaignPostReview', () => ({ CampaignPostReview: () => null }));
jest.mock('@/app/(dashboard)/campaigns/[id]/TrackedLinks', () => ({ TrackedLinks: () => null }));
// The ui barrel pulls in ESM-only markdown modules; load only what the page uses.
jest.mock('@/components/ui', () => ({
  Button: jest.requireActual('@/components/ui/Button').default,
  FormField: jest.requireActual('@/components/ui/FormField').default,
  LoadingSpinner: () => null,
  EmptyState: () => null,
  StatusBadge: () => null,
  useToast: () => ({ success: jest.fn(), error: jest.fn(), info: jest.fn(), warning: jest.fn() }),
}));

describe('Campaign content forms', () => {
  beforeEach(() => {
    mockAddContent.mockReset();
    mockUpdateContent.mockReset();
  });

  test('Add Content opens a form whose fields all have labels', () => {
    render(<CampaignDetail campaignId="c1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Add Content' }));

    const form = within(screen.getByRole('form', { name: 'Add content' }));
    expect(form.getByLabelText(/^Title/)).toBeInstanceOf(HTMLInputElement);
    expect(form.getByLabelText('Content Type')).toBeInstanceOf(HTMLSelectElement);
    expect(form.getByLabelText(/^Body/)).toBeInstanceOf(HTMLTextAreaElement);

    fireEvent.change(form.getByLabelText(/^Title/), { target: { value: 'Launch day' } });
    fireEvent.change(form.getByLabelText(/^Body/), { target: { value: 'We are live' } });
    fireEvent.click(form.getByRole('button', { name: 'Add Content' }));

    expect(mockAddContent).toHaveBeenCalledWith(
      'c1',
      expect.objectContaining({ title: 'Launch day', body: 'We are live' })
    );
  });

  test('the edit button names its post and opens it in a labelled form', () => {
    render(<CampaignDetail campaignId="c1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Teaser' }));

    const form = within(screen.getByRole('form', { name: 'Edit Teaser' }));
    expect(form.getByLabelText(/^Title/)).toHaveValue('Teaser');
    expect(form.getByLabelText('Content Type')).toHaveValue('thread');
    expect(form.getByLabelText(/^Body/)).toHaveValue('Coming soon');
  });
});
