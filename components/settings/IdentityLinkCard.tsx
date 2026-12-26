/** Lets someone add their Celladore Identity sign-in. Shows nothing while that is switched off. */
'use client';

import { useEffect, useState } from 'react';
import { leaveAppFor } from '@/lib/auth/leave-app';
import styles from '@/styles/PlatformSettings.module.css';

interface LinkableProvider {
  id: string;
  name: string;
  linked: boolean;
}

const MISMATCH =
  'That sign-in belongs to another OmniPost account, or this account already has a different one. Nothing was changed.';

export function IdentityLinkCard() {
  const [providers, setProviders] = useState<LinkableProvider[]>([]);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const response = await fetch('/api/auth/identity-link', { cache: 'no-store' });
        const data = response.ok ? await response.json() : null;
        if (!cancelled && Array.isArray(data?.providers)) {
          setProviders(data.providers as LinkableProvider[]);
        }
      } catch {
        // Adding a sign-in is optional, so the page works without it.
      }
    }
    if (new URLSearchParams(globalThis.location.search).get('identity') === 'mismatch') {
      setError(MISMATCH);
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  async function link(provider: LinkableProvider) {
    setPending(provider.id);
    setError(null);
    try {
      const response = await fetch('/api/auth/identity-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: provider.id }),
      });
      const data = await response.json();
      if (!response.ok || typeof data.url !== 'string') throw new Error('Not started');
      leaveAppFor(data.url);
    } catch {
      setError(`${provider.name} could not be reached. Please try again.`);
      setPending(null);
    }
  }

  if (providers.length === 0) return null;

  return (
    <>
      {providers.map(provider => (
        <div key={provider.id} className={styles.settingsCard}>
          <h3>{provider.name}</h3>
          <p>
            {provider.linked
              ? 'Linked. You can use it to sign in to this account.'
              : 'Add this sign-in to your account. The way you sign in now keeps working.'}
          </p>
          {error && <p role="alert">{error}</p>}
          {!provider.linked && (
            <button
              type="button"
              className={styles.connectButton}
              onClick={() => void link(provider)}
              disabled={pending !== null}
            >
              {pending === provider.id ? 'Opening...' : `Link ${provider.name}`}
            </button>
          )}
        </div>
      ))}
    </>
  );
}
