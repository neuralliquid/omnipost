import { useEffect, useState } from 'react';
import { apiClient } from '@/lib/api-client';
import { type Platform, platforms } from '@/lib/config/platforms';

const ALWAYS_SHOWN = platforms.filter(platform => !platform.hiddenUntilConfigured);

/**
 * The platforms to offer: every ordinary one, plus those that stay hidden until
 * this deployment is set up for them. A failed check leaves those hidden.
 */
export function useConfiguredPlatforms(): Platform[] {
  const [shown, setShown] = useState<Platform[]>(ALWAYS_SHOWN);

  useEffect(() => {
    if (ALWAYS_SHOWN.length === platforms.length) return;
    let cancelled = false;
    void (async () => {
      try {
        const { connections } = await apiClient.get<{
          connections: Record<string, { configured?: boolean } | undefined>;
        }>('/api/platforms/connections');
        if (cancelled) return;
        setShown(
          platforms.filter(
            platform => !platform.hiddenUntilConfigured || connections[platform.slug]?.configured
          )
        );
      } catch {
        // The ordinary platforms are already shown.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return shown;
}
