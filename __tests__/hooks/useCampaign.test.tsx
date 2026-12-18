import { act, renderHook, waitFor } from '@testing-library/react';
import { useCampaign } from '@/hooks/useCampaign';
import { aerospaceCampaignSeed } from '@/lib/seed/aerospace-campaign';
import { omnipostXCampaignSeed } from '@/lib/seed/omnipost-x-campaign';
import type { Campaign } from '@/types/campaign';

function envelope(campaign: Campaign, version = 1) {
  return {
    campaign,
    version,
    versionId: `version-${campaign.id}-${version}`,
    snapshotHash: `sha256:${'a'.repeat(64)}`,
    contentHashes: {},
  };
}

function jsonResponse(payload: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  } as Response;
}

describe('useCampaign server persistence', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    localStorage.clear();
    jest.restoreAllMocks();
  });

  test('hydrates from the API and migrates legacy browser campaigns once', async () => {
    const legacyCampaign = JSON.parse(JSON.stringify(aerospaceCampaignSeed)) as {
      contentItems: Array<{ adaptations: Array<{ variantId?: string }> }>;
    };
    delete legacyCampaign.contentItems[0].adaptations[0].variantId;
    localStorage.setItem('content-campaigns', JSON.stringify([legacyCampaign]));
    const fetchMock = jest
      .fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
      .mockResolvedValueOnce(jsonResponse(envelope(omnipostXCampaignSeed), 201))
      .mockResolvedValueOnce(jsonResponse({ campaigns: [envelope(omnipostXCampaignSeed)] }))
      .mockResolvedValueOnce(jsonResponse(envelope(aerospaceCampaignSeed), 201));
    globalThis.fetch = fetchMock;

    const { result, unmount } = renderHook(() => useCampaign());

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.campaigns.map(campaign => campaign.id).sort()).toEqual(
      [omnipostXCampaignSeed.id, aerospaceCampaignSeed.id].sort()
    );
    expect(localStorage.getItem('content-campaigns')).toBeNull();
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      '/api/campaigns/import',
      expect.objectContaining({ method: 'POST' })
    );
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/campaigns', expect.any(Object));
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      '/api/campaigns',
      expect.objectContaining({ method: 'POST' })
    );
    const importInit = fetchMock.mock.calls[2][1];
    const importPayload = JSON.parse(String(importInit?.body)) as {
      campaign: Campaign;
      source: string;
    };
    expect(importPayload.source).toBe('browser-import');
    expect(importPayload.campaign.contentItems[0].adaptations[0].variantId).toMatch(/^legacy-0-/);

    unmount();
  });

  test('keeps a failed legacy import visible and recoverable', async () => {
    localStorage.setItem('content-campaigns', JSON.stringify([aerospaceCampaignSeed]));
    const fetchMock = jest
      .fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
      .mockResolvedValueOnce(jsonResponse(envelope(omnipostXCampaignSeed), 201))
      .mockResolvedValueOnce(jsonResponse({ campaigns: [envelope(omnipostXCampaignSeed)] }))
      .mockResolvedValueOnce(jsonResponse({ message: 'Import failed' }, 400));
    globalThis.fetch = fetchMock;

    const { result, unmount } = renderHook(() => useCampaign());

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.campaigns.map(campaign => campaign.id)).toContain(
      aerospaceCampaignSeed.id
    );
    expect(result.current.error).toBe(
      'Some browser campaigns could not be imported; local copies remain.'
    );
    expect(localStorage.getItem('content-campaigns')).not.toBeNull();

    unmount();
  });

  test('reports a failed save instead of claiming success, and saves on retry', async () => {
    const fetchMock = jest
      .fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
      .mockResolvedValueOnce(jsonResponse(envelope(omnipostXCampaignSeed), 201))
      .mockResolvedValueOnce(jsonResponse({ campaigns: [envelope(omnipostXCampaignSeed)] }))
      .mockResolvedValueOnce(jsonResponse({ message: 'Database unavailable' }, 503));
    globalThis.fetch = fetchMock;

    const { result, unmount } = renderHook(() => useCampaign());
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.saveState).toBe('idle');

    act(() => {
      result.current.updateCampaign(omnipostXCampaignSeed.id, { name: 'Renamed campaign' });
    });

    await waitFor(() => expect(result.current.saveState).toBe('failed'));
    expect(result.current.saveError).toBe('Database unavailable');
    expect(result.current.error).toBeNull();
    expect(result.current.lastSavedAt).toBeNull();

    const renamed = { ...omnipostXCampaignSeed, name: 'Renamed campaign' };
    fetchMock.mockResolvedValueOnce(jsonResponse(envelope(renamed, 2)));
    act(() => {
      result.current.retrySave();
    });

    await waitFor(() => expect(result.current.saveState).toBe('saved'));
    expect(result.current.saveError).toBeNull();
    expect(result.current.lastSavedAt).toBeInstanceOf(Date);
    const lastCall = fetchMock.mock.calls[fetchMock.mock.calls.length - 1];
    expect(lastCall[0]).toBe(`/api/campaigns/${encodeURIComponent(omnipostXCampaignSeed.id)}`);
    expect(lastCall[1]).toEqual(expect.objectContaining({ method: 'PUT' }));

    unmount();
  });

  test('does not report saved while a newer edit is still being saved', async () => {
    let finishFirstSave: (response: Response) => void = () => undefined;
    const firstSave = new Promise<Response>(resolve => {
      finishFirstSave = resolve;
    });
    const fetchMock = jest
      .fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
      .mockResolvedValueOnce(jsonResponse(envelope(omnipostXCampaignSeed), 201))
      .mockResolvedValueOnce(jsonResponse({ campaigns: [envelope(omnipostXCampaignSeed)] }))
      .mockReturnValueOnce(firstSave);
    globalThis.fetch = fetchMock;

    const { result, unmount } = renderHook(() => useCampaign());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    act(() => {
      result.current.updateCampaign(omnipostXCampaignSeed.id, { name: 'First edit' });
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));

    act(() => {
      result.current.updateCampaign(omnipostXCampaignSeed.id, { name: 'Second edit' });
    });
    await waitFor(() => expect(result.current.saveState).toBe('saving'));
    // Let the newer save's debounce start it before the first request returns.
    await act(async () => {
      await new Promise(resolve => globalThis.setTimeout(resolve, 300));
    });

    let finishSecondSave: (response: Response) => void = () => undefined;
    fetchMock.mockReturnValueOnce(
      new Promise<Response>(resolve => {
        finishSecondSave = resolve;
      })
    );
    await act(async () => {
      finishFirstSave(jsonResponse(envelope({ ...omnipostXCampaignSeed, name: 'First edit' }, 2)));
      await firstSave;
    });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
    expect(result.current.saveState).toBe('saving');
    expect(result.current.lastSavedAt).toBeNull();

    await act(async () => {
      finishSecondSave(
        jsonResponse(envelope({ ...omnipostXCampaignSeed, name: 'Second edit' }, 3))
      );
    });
    await waitFor(() => expect(result.current.saveState).toBe('saved'));

    unmount();
  });

  test('a save that finishes before a newer edit is sent does not report saved', async () => {
    let finishFirstSave: (response: Response) => void = () => undefined;
    const firstSave = new Promise<Response>(resolve => {
      finishFirstSave = resolve;
    });
    const fetchMock = jest
      .fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
      .mockResolvedValueOnce(jsonResponse(envelope(omnipostXCampaignSeed), 201))
      .mockResolvedValueOnce(jsonResponse({ campaigns: [envelope(omnipostXCampaignSeed)] }))
      .mockReturnValueOnce(firstSave);
    globalThis.fetch = fetchMock;

    const { result, unmount } = renderHook(() => useCampaign());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    act(() => {
      result.current.updateCampaign(omnipostXCampaignSeed.id, { name: 'First edit' });
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));

    // The second edit is still waiting for its debounce when the first save finishes.
    act(() => {
      result.current.updateCampaign(omnipostXCampaignSeed.id, { name: 'Second edit' });
    });
    await act(async () => {
      finishFirstSave(jsonResponse(envelope({ ...omnipostXCampaignSeed, name: 'First edit' }, 2)));
      await firstSave;
    });
    expect(result.current.saveState).toBe('saving');
    expect(result.current.lastSavedAt).toBeNull();

    fetchMock.mockResolvedValueOnce(
      jsonResponse(envelope({ ...omnipostXCampaignSeed, name: 'Second edit' }, 3))
    );
    await waitFor(() => expect(result.current.saveState).toBe('saved'));
    expect(fetchMock).toHaveBeenCalledTimes(4);

    unmount();
  });

  test('deletes a campaign on the server when it is removed while its first save is running', async () => {
    let finishCreate: (response: Response) => void = () => undefined;
    const createRequest = new Promise<Response>(resolve => {
      finishCreate = resolve;
    });
    const fetchMock = jest
      .fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
      .mockResolvedValueOnce(jsonResponse(envelope(omnipostXCampaignSeed), 201))
      .mockResolvedValueOnce(jsonResponse({ campaigns: [envelope(omnipostXCampaignSeed)] }))
      .mockReturnValueOnce(createRequest);
    globalThis.fetch = fetchMock;

    const { result, unmount } = renderHook(() => useCampaign());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    let created: Campaign | undefined;
    act(() => {
      created = result.current.createCampaign({ name: 'Short-lived campaign' });
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(fetchMock.mock.calls[2][1]).toEqual(expect.objectContaining({ method: 'POST' }));

    act(() => {
      result.current.deleteCampaign(created!.id);
    });
    // Let the delete's debounce queue its save behind the running create.
    await act(async () => {
      await new Promise(resolve => globalThis.setTimeout(resolve, 300));
    });

    fetchMock.mockResolvedValueOnce(jsonResponse(null, 204));
    await act(async () => {
      finishCreate(jsonResponse(envelope(created!), 201));
      await createRequest;
    });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
    expect(fetchMock.mock.calls[3][0]).toBe(`/api/campaigns/${encodeURIComponent(created!.id)}`);
    expect(fetchMock.mock.calls[3][1]).toEqual(expect.objectContaining({ method: 'DELETE' }));
    await waitFor(() => expect(result.current.saveState).toBe('saved'));

    unmount();
  });
});
