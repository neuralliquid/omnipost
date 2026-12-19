'use client';

import { useEffect, useState } from 'react';
import { useAuth } from '@/components/providers/AuthProvider';
import { useAiAvailability } from '@/hooks/useAiAssist';
import { useSetupSteps } from '@/hooks/useSetupSteps';
import { apiClient } from '@/lib/api-client';
import { loadStoredContent, canReadStoredContent } from '@/lib/content/local-content';
import {
  computeGettingStarted,
  type GettingStartedFacts,
  type GettingStartedProgress,
} from '@/lib/onboarding/getting-started';

const SERIES_STORAGE_KEY = 'content-series';

function readSeriesCount(): number | null {
  try {
    const raw = localStorage.getItem(SERIES_STORAGE_KEY);
    if (!raw) return 0;
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.length : null;
  } catch {
    return null;
  }
}

/**
 * Gathers each fact from where it really lives: connections and campaigns on the server, posts and
 * series in this browser's storage. A source that fails stays `null`, never "zero".
 */
export function useGettingStarted(): { progress: GettingStartedProgress | null } {
  const { user, isLoading: authLoading } = useAuth();
  const { steps, isLoading: stepsLoading, error: stepsError } = useSetupSteps();
  const aiState = useAiAvailability();
  const [server, setServer] = useState<{
    connectedPlatforms: number | null;
    campaignCount: number | null;
  } | null>(null);
  const [local, setLocal] = useState<Pick<
    GettingStartedFacts,
    'contentCount' | 'approvedContentCount' | 'seriesCount'
  > | null>(null);

  useEffect(() => {
    if (authLoading) return;
    // Blocked storage reads as an empty list, which would tell the member to redo finished steps.
    if (!canReadStoredContent()) {
      setLocal({ contentCount: null, approvedContentCount: null, seriesCount: readSeriesCount() });
      return;
    }
    const items = loadStoredContent(user?.id ?? null);
    setLocal({
      contentCount: items.length,
      approvedContentCount: items.filter(item =>
        ['scheduled', 'queued', 'processing', 'published'].includes(item.status)
      ).length,
      seriesCount: readSeriesCount(),
    });
  }, [authLoading, user?.id]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      apiClient
        .get<{ connections: Record<string, { status?: string } | undefined> }>(
          '/api/platforms/connections'
        )
        .then(
          response =>
            Object.values(response.connections ?? {}).filter(
              connection => connection?.status === 'connected'
            ).length
        )
        .catch(() => null),
      apiClient
        .get<{ campaigns: unknown[] }>('/api/campaigns')
        .then(response => (Array.isArray(response.campaigns) ? response.campaigns.length : null))
        .catch(() => null),
    ]).then(([connectedPlatforms, campaignCount]) => {
      if (!cancelled) setServer({ connectedPlatforms, campaignCount });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!server || !local || stepsLoading || aiState === 'checking') return { progress: null };

  return {
    progress: computeGettingStarted({
      ...local,
      ...server,
      aiAvailable: aiState === 'available',
      // If setup status could not be read, say nothing rather than guess a count.
      pendingAdminSteps: stepsError
        ? 0
        : steps.filter(step => step.status === 'pending' && step.owner === 'admin').length,
    }),
  };
}
