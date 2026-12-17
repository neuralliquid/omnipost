/**
 * TrackedLinks Component Tests
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { TrackedLinks } from '@/app/(dashboard)/campaigns/[id]/TrackedLinks';

// The ui barrel pulls in ESM-only markdown modules; load only what the panel uses.
jest.mock('@/components/ui', () => ({
  Button: jest.requireActual('@/components/ui/Button').default,
}));

const tracking = { landingUrl: 'https://example.com/start', utmCampaign: 'spring_launch' };
const channelUrl = 'https://example.com/start?utm_campaign=spring_launch&mtk=abc123';

function linksResponse(saved: typeof tracking | null) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      configured: saved !== null,
      tracking: saved,
      posts: [],
      channels: saved ? [{ channel: 'facebook_ad', label: 'Facebook ad', url: channelUrl }] : [],
    }),
  } as Response;
}

const fetchMock = jest.fn<Promise<Response>, Parameters<typeof fetch>>();

beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
});

describe('TrackedLinks', () => {
  it('keeps reading until the saved tracking settings match the ones on screen', async () => {
    fetchMock
      .mockResolvedValueOnce(linksResponse({ ...tracking, utmCampaign: 'older_name' }))
      .mockResolvedValueOnce(linksResponse(tracking));

    render(
      <TrackedLinks campaignId="c1" updatedAt="2026-01-01T00:00:00.000Z" tracking={tracking} />
    );

    expect(await screen.findByText(channelUrl)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('accepts a saved copy with no tracking when none is on screen', async () => {
    fetchMock.mockResolvedValueOnce(linksResponse(null));

    render(<TrackedLinks campaignId="c1" updatedAt="2026-01-01T00:00:00.000Z" />);

    expect(await screen.findByText(/add a landing page and UTM campaign name/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('offers to try again after a failed request and recovers', async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) } as Response)
      .mockResolvedValueOnce(linksResponse(tracking));

    render(
      <TrackedLinks campaignId="c1" updatedAt="2026-01-01T00:00:00.000Z" tracking={tracking} />
    );

    expect(await screen.findByText('Tracked links could not be loaded.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(screen.getByText(channelUrl)).toBeInTheDocument());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('offers to try again once the retry budget runs out', async () => {
    jest.useFakeTimers();
    try {
      fetchMock.mockResolvedValue(linksResponse({ ...tracking, utmCampaign: 'older_name' }));

      render(
        <TrackedLinks campaignId="c1" updatedAt="2026-01-01T00:00:00.000Z" tracking={tracking} />
      );

      for (let i = 0; i < 10; i += 1) {
        await act(() => jest.runOnlyPendingTimersAsync());
      }
      expect(await screen.findByText(/still saving/)).toBeInTheDocument();
      const callsBeforeRetry = fetchMock.mock.calls.length;

      fetchMock.mockResolvedValue(linksResponse(tracking));
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await act(() => jest.runOnlyPendingTimersAsync());

      expect(await screen.findByText(channelUrl)).toBeInTheDocument();
      expect(fetchMock.mock.calls.length).toBe(callsBeforeRetry + 1);
    } finally {
      jest.useRealTimers();
    }
  });
});
