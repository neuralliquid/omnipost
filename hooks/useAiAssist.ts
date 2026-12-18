'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiClient } from '@/lib/api-client';
import type { AiAssistOperation, AiAssistResult } from '@/lib/ai/assist';

export interface AiAssistInput {
  operation: AiAssistOperation;
  text: string;
  platform?: string;
  characterLimit?: number;
}

type AvailabilityState = 'checking' | 'available' | 'unavailable';

// One request serves every AI control on a page; a page can show several.
let availabilityRequest: Promise<boolean> | null = null;

function checkAvailability(): Promise<boolean> {
  availabilityRequest ??= apiClient
    .get<{ available: boolean }>('/api/ai/assist')
    .then(response => response.available)
    .catch(() => {
      // Try again next time rather than caching a transient failure.
      availabilityRequest = null;
      return false;
    });
  return availabilityRequest;
}

/** Test seam: forget the cached availability. */
export function resetAiAvailabilityCache(): void {
  availabilityRequest = null;
}

/** Whether AI assistance is set up. */
export function useAiAvailability(): AvailabilityState {
  const [state, setState] = useState<AvailabilityState>('checking');
  useEffect(() => {
    let cancelled = false;
    void checkAvailability().then(available => {
      if (!cancelled) setState(available ? 'available' : 'unavailable');
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return state;
}

/** Runs one AI suggestion at a time and keeps its pending, error and result state together. */
export function useAiAssist() {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AiAssistResult | null>(null);

  const run = useCallback(async (input: AiAssistInput) => {
    setIsLoading(true);
    setError(null);
    setResult(null);
    try {
      setResult(await apiClient.post<AiAssistResult>('/api/ai/assist', input));
    } catch {
      setError('The AI could not help with this right now. Try again in a moment.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  const clear = useCallback(() => {
    setResult(null);
    setError(null);
  }, []);

  return { run, clear, isLoading, error, result };
}
