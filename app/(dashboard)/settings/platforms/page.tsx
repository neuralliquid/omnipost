/**
 * Platform Connections Settings Page
 *
 * X uses a server-owned OAuth lifecycle. Tokens never enter browser state.
 */

'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/components/providers/AuthProvider';
import { ConfirmDialog } from '@/components/ui/Dialog';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { platforms, platformConfigurations } from '@/lib/config/platforms';
import { apiClient } from '@/lib/api-client';
import type { PlatformCapacitySignals } from '@/lib/platforms/capacity';
import { platformOperationalProfiles } from '@/lib/platforms/operational-profiles';
import { useAnalytics } from '@/hooks/useAnalytics';
import styles from '@/styles/PlatformSettings.module.css';

interface PlatformConnection {
  platform: 'twitter';
  connected: boolean;
  configured: boolean;
  status: 'connected' | 'expired' | 'revoked';
  username?: string;
  scopes: string[];
  expiresAt?: string;
  connectedAt?: string;
}

interface PlatformConnectionsResponse {
  connections: {
    twitter: PlatformConnection;
  };
  capacity: PlatformCapacitySignals;
}

type ModalState = { type: 'disconnect'; platformSlug: string } | null;

function getPlatformIconLetter(slug: string): string {
  const map: Record<string, string> = {
    facebook: 'f',
    instagram: 'Ig',
    linkedin: 'in',
    twitter: 'X',
  };
  return map[slug] ?? slug.charAt(0).toUpperCase();
}

function getIconColorClass(slug: string): string {
  const map: Record<string, string> = {
    facebook: styles.iconFacebook,
    instagram: styles.iconInstagram,
    linkedin: styles.iconLinkedin,
    twitter: styles.iconTwitter,
  };
  return map[slug] ?? '';
}

const settingsPlatforms = platforms.filter(platform => platform.slug !== 'custom-channel');

export function PlatformSettingsPage() {
  const { isAuthenticated, isLoading } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [connections, setConnections] = useState<PlatformConnectionsResponse['connections']>();
  const [capacity, setCapacity] = useState<PlatformCapacitySignals>();
  const [connectionsLoading, setConnectionsLoading] = useState(true);
  const [operationError, setOperationError] = useState('');
  const [modal, setModal] = useState<ModalState>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const [notice, setNotice] = useState('');
  const { track } = useAnalytics();

  const loadConnections = useCallback(async () => {
    try {
      const response = await apiClient.get<PlatformConnectionsResponse>(
        '/api/platforms/connections'
      );
      setConnections(response.connections);
      setCapacity(response.capacity);
    } catch {
      setOperationError('Platform connection status could not be loaded.');
    } finally {
      setConnectionsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isAuthenticated && !isLoading) {
      router.push('/login');
      return;
    }
    if (isAuthenticated) void loadConnections();
  }, [isAuthenticated, isLoading, loadConnections, router]);

  useEffect(() => {
    const outcome = searchParams.get('xConnection');
    if (outcome === 'success') {
      track('platform_connected', { platformName: 'X' });
    } else if (outcome === 'denied') {
      setOperationError('X authorization was cancelled.');
    } else if (outcome === 'invalid') {
      setOperationError('The X authorization request expired or could not be verified.');
    } else if (outcome === 'failed') {
      setOperationError('X could not be connected. Please try again.');
    } else if (outcome === 'moved') {
      setOperationError('OmniPost has moved to this address. Choose Connect again to link X.');
    }
    if (outcome) router.replace('/settings/platforms');
  }, [router, searchParams, track]);

  const handleConnect = useCallback(async (platformSlug: string) => {
    if (platformSlug !== 'twitter') return;
    setOperationError('');
    try {
      const response = await apiClient.post<{
        authorizationUrl: string | null;
        restartUrl?: string;
      }>('/api/platforms/x/connect');
      const target = response.authorizationUrl ?? response.restartUrl;
      if (!target) throw new Error('No X authorization URL');
      globalThis.location.assign(target);
    } catch {
      setOperationError('X authorization could not be started.');
    }
  }, []);

  const handleDisconnect = useCallback(async () => {
    setOperationError('');
    setNotice('');
    setDisconnecting(true);
    try {
      const response = await apiClient.delete<{ disconnected: boolean }>('/api/platforms/x');
      setModal(null);
      await loadConnections();
      if (!response.disconnected) {
        setOperationError(
          'The X connection changed before it could be disconnected. Review it and try again.'
        );
        return;
      }
      track('platform_disconnected', { platformName: 'X', totalPlatforms: 0 });
      setNotice('X was disconnected.');
    } catch {
      // Close the dialog so the error banner behind it is visible and not inert.
      setModal(null);
      setOperationError('X could not be disconnected. Please try again.');
    } finally {
      setDisconnecting(false);
    }
  }, [loadConnections, track]);

  if (isLoading || (isAuthenticated && connectionsLoading)) {
    return <LoadingSpinner size="lg" label="Loading..." />;
  }
  if (!isAuthenticated) return null;

  return (
    <>
      <div className={styles.pageHeader}>
        <h1>Platform Connections</h1>
        <p>Connect your social media accounts to publish content across platforms.</p>
      </div>

      {operationError && (
        <div className={styles.mockNotice} role="alert">
          {operationError}
        </div>
      )}
      {notice && (
        <div className={styles.mockNotice} role="status">
          {notice}
        </div>
      )}

      <div className={styles.platformGrid}>
        {settingsPlatforms.map(platform => {
          const connection = platform.slug === 'twitter' ? connections?.twitter : undefined;
          const isConnected = Boolean(connection?.connected);
          const requiresReconnect = connection?.status === 'expired';
          const requiresConfiguration =
            platform.slug === 'twitter' && connection?.configured === false;
          const config = platformConfigurations[platform.slug];
          const operationalProfile = platformOperationalProfiles[platform.slug];
          const capacitySignal = platform.slug === 'twitter' ? capacity?.twitter : undefined;
          const isComingSoon = platform.comingSoon;

          return (
            <div
              key={platform.slug}
              className={`${styles.platformCard} ${isConnected ? styles.platformCardConnected : ''} ${
                isComingSoon ? styles.platformCardComingSoon : ''
              }`}
            >
              <div className={styles.cardTop}>
                <div className={`${styles.platformIcon} ${getIconColorClass(platform.slug)}`}>
                  {getPlatformIconLetter(platform.slug)}
                </div>
                <div className={styles.platformInfo}>
                  <h3>{platform.name}</h3>
                  {platform.description && (
                    <p className={styles.platformDescription}>{platform.description}</p>
                  )}
                </div>
              </div>

              <div>
                <span
                  className={`${styles.statusBadge} ${
                    isComingSoon
                      ? styles.statusComingSoon
                      : isConnected
                        ? styles.statusConnected
                        : styles.statusDisconnected
                  }`}
                >
                  <span
                    className={`${styles.statusDot} ${
                      isComingSoon
                        ? styles.statusDotComingSoon
                        : isConnected
                          ? styles.statusDotConnected
                          : styles.statusDotDisconnected
                    }`}
                  />
                  {isComingSoon
                    ? 'Coming Soon'
                    : requiresConfiguration
                      ? 'Configuration Required'
                      : requiresReconnect
                        ? 'Reconnect Required'
                        : isConnected
                          ? 'Connected'
                          : 'Not Connected'}
                </span>
              </div>

              {connection?.username && (
                <div className={styles.connectedInfo}>
                  <strong>Handle:</strong> @{connection.username}
                </div>
              )}

              {config?.capabilities && (
                <div>
                  <div className={styles.detailLabel}>
                    {isComingSoon ? 'Planned message types' : 'Available message types'}
                  </div>
                  <div className={styles.capabilities}>
                    {config.capabilities.map(capability => (
                      <span key={capability} className={styles.capabilityTag}>
                        {capability}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {operationalProfile && (
                <div className={styles.operationalDetails}>
                  <dl>
                    <div>
                      <dt>Content limit</dt>
                      <dd>{operationalProfile.contentLimit}</dd>
                    </div>
                    <div>
                      <dt>Access</dt>
                      <dd>{operationalProfile.accessModel}</dd>
                    </div>
                    <div>
                      <dt>Test surface</dt>
                      <dd>{operationalProfile.testSurface}</dd>
                    </div>
                    <div>
                      <dt>Cost</dt>
                      <dd>{operationalProfile.costSummary.join(' · ')}</dd>
                    </div>
                    <div>
                      <dt>Quota</dt>
                      <dd>{operationalProfile.quotaSummary}</dd>
                    </div>
                    <div>
                      <dt>Credits</dt>
                      <dd>{operationalProfile.balanceSummary}</dd>
                    </div>
                  </dl>
                  {capacitySignal?.billingState === 'blocked' && (
                    <div className={styles.capacityBlocked} role="status">
                      <strong>Publishing blocked</strong>
                      <span>{capacitySignal.message}</span>
                    </div>
                  )}
                  <div className={styles.providerReference}>
                    <a href={operationalProfile.referenceUrl} target="_blank" rel="noreferrer">
                      {operationalProfile.referenceLabel}
                    </a>
                    <span>Verified {operationalProfile.verifiedAt}</span>
                  </div>
                </div>
              )}

              <div className={styles.cardActions}>
                {isConnected ? (
                  <button
                    className={`${styles.connectButton} ${styles.connectButtonDanger}`}
                    onClick={() => setModal({ type: 'disconnect', platformSlug: platform.slug })}
                  >
                    Disconnect
                  </button>
                ) : (
                  <>
                    <button
                      className={`${styles.connectButton} ${styles.connectButtonPrimary}`}
                      onClick={() => void handleConnect(platform.slug)}
                      disabled={
                        isComingSoon || platform.slug !== 'twitter' || requiresConfiguration
                      }
                    >
                      {isComingSoon ? 'Coming Soon' : requiresReconnect ? 'Reconnect' : 'Connect'}
                    </button>
                    {requiresReconnect && (
                      <button
                        className={`${styles.connectButton} ${styles.connectButtonDanger}`}
                        onClick={() =>
                          setModal({ type: 'disconnect', platformSlug: platform.slug })
                        }
                      >
                        Remove
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <ConfirmDialog
        open={modal?.type === 'disconnect'}
        title="Disconnect X?"
        description="OmniPost will revoke the authorization and remove its stored tokens. Posts already scheduled to X will fail until you reconnect."
        confirmLabel="Disconnect"
        destructive
        pending={disconnecting}
        onCancel={() => setModal(null)}
        onConfirm={() => void handleDisconnect()}
      />
    </>
  );
}

export default PlatformSettingsPage;
