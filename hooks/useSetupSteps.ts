'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiClient } from '@/lib/api-client';
import type { SetupStepView } from '@/lib/setup/steps';

interface SetupStepsResponse {
  steps: SetupStepView[];
}

export function useSetupSteps() {
  const [steps, setSteps] = useState<SetupStepView[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setIsLoading(true);
    try {
      const response = await apiClient.get<SetupStepsResponse>('/api/setup/steps');
      setSteps(response.steps);
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load setup steps');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { steps, isLoading, error, refresh };
}
