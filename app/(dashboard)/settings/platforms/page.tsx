/**
 * Platform Connections Settings Page
 *
 * Every connectable platform uses a server-owned OAuth lifecycle. Tokens never enter
 * browser state. Facebook and Instagram share one Meta connection.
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
import { PendingNotice } from '@/components/setup/PendingNotice';
import type { SetupFeature } from '@/lib/setup/steps';
import styles from '@/styles/PlatformSettings.module.css';

type ConnectablePlatform = 'twitter' | 'linkedin' | 'facebook' | 'instagram' | 'tiktok';

interface PlatformConnection {
  platform: ConnectablePlatform;
  connected: boolean;
  configured: boolean;
  status: 'connected' | 'expired' | 'revoked';
  username?: string;
  scopes: string[];
  expiresAt?: string;
  connectedAt?: string;
}

interface PlatformConnectionsResponse {
  connections: Partial<Record<ConnectablePlatform, PlatformConnection>>;
  capacity: PlatformCapacitySignals;
}

type ModalState = { type: 'disconnect'; platformSlug: string } | null;

function getPlatformIconLetter(slug: string): string {
  const map: Record<string, string> = {
    facebook: 'f',
    instagram: 'Ig',
    linkedin: 'in',
    tiktok: 'Tt',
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

interface ConnectableTarget {
  label: string;
  connectPath: string;
  disconnectPath: string;
  outcomeParam: string;
  /** What disconnecting does, as the confirmation states it. */
  disconnectNote: string;
  /** Other platforms that one authorization connects and disconnects together. */
  sharedWith?: string;
}

const CONNECTABLE: Record<ConnectablePlatform, ConnectableTarget> = {
  twitter: {
    label: 'X',
    connectPath: '/api/platforms/x/connect',
    disconnectPath: '/api/platforms/x',
    outcomeParam: 'xConnection',
    disconnectNote: 'OmniPost will revoke its access at X and remove its stored connection.',
  },
  linkedin: {
    label: 'LinkedIn',
    connectPath: '/api/platforms/linkedin/connect',
    disconnectPath: '/api/platforms/linkedin',
    outcomeParam: 'linkedinConnection',
    disconnectNote:
      'OmniPost will remove its stored connection. LinkedIn may not let OmniPost revoke its access from here, so to remove that access fully, remove OmniPost in LinkedIn under Settings > Data privacy > Permitted services.',
  },
  facebook: {
    label: 'Facebook',
    connectPath: '/api/platforms/meta/connect',
    disconnectPath: '/api/platforms/meta',
    outcomeParam: 'metaConnection',
    disconnectNote:
      'OmniPost will remove its stored connection. To remove its access at Meta too, remove OmniPost in Facebook under Settings & privacy > Settings > Business integrations.',
    sharedWith: 'Instagram',
  },
  instagram: {
    label: 'Instagram',
    connectPath: '/api/platforms/meta/connect',
    disconnectPath: '/api/platforms/meta',
    outcomeParam: 'metaConnection',
    disconnectNote:
      'OmniPost will remove its stored connection. To remove its access at Meta too, remove OmniPost in Facebook under Settings & privacy > Settings > Business integrations.',
    sharedWith: 'Facebook',
  },
  tiktok: {
    label: 'TikTok',
    connectPath: '/api/platforms/tiktok/connect',
    disconnectPath: '/api/platforms/tiktok',
    outcomeParam: 'tiktokConnection',
    disconnectNote: 'OmniPost will revoke its access at TikTok and remove its stored connection.',
  },
};

/** Outcome messages, keyed by the value a callback puts in its outcome parameter. */
const OUTCOME_ERRORS: Record<string, (label: string) => string> = {
  denied: label => `${label} authorization was cancelled.`,
  invalid: label => `The ${label} authorization request expired or could not be verified.`,
  failed: label => `${label} could not be connected. Please try again.`,
  error: label => `${label} could not be connected. Please try again.`,
  moved: label => `OmniPost has moved to this address. Choose Connect again to link ${label}.`,
  no_page: () =>
    'Meta connected, but no Facebook Page was found. Make sure the account manages the Page and that it was selected during sign-in, then connect again.',
};

/** One entry per outcome parameter, since Facebook and Instagram share one. */
const OUTCOME_TARGETS: { label: string; outcomeParam: string }[] = [
  { label: 'X', outcomeParam: 'xConnection' },
  { label: 'LinkedIn', outcomeParam: 'linkedinConnection' },
  { label: 'Meta', outcomeParam: 'metaConnection' },
  { label: 'TikTok', outcomeParam: 'tiktokConnection' },
];

const PLATFORM_SETUP_FEATURES: readonly SetupFeature[] = [
  'linkedin',
  'facebook',
  'instagram',
  'tiktok',
  'media',
];

function isConnectable(slug: string): slug is ConnectablePlatform {
  return Object.prototype.hasOwnProperty.call(CONNECTABLE, slug);
}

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
    let handled = false;
    for (const { label, outcomeParam } of OUTCOME_TARGETS) {
      const outcome = searchParams.get(outcomeParam);
      if (!outcome) continue;
      handled = true;
      if (outcome === 'success' || outcome === 'connected') {
        track('platform_connected', { platformName: label });
      } else {
        const message = OUTCOME_ERRORS[outcome];
        if (message) setOperationError(message(label));
      }
    }
    if (handled) router.replace('/settings/platforms');
  }, [router, searchParams, track]);

  const handleConnect = useCallback(async (platformSlug: string) => {
    if (!isConnectable(platformSlug)) return;
    const target = CONNECTABLE[platformSlug];
    setOperationError('');
    try {
      const response = await apiClient.post<{
        authorizationUrl: string | null;
        restartUrl?: string;
      }>(target.connectPath);
      const next = response.authorizationUrl ?? response.restartUrl;
      if (!next) throw new Error(`No ${target.label} authorization URL`);
      globalThis.location.assign(next);
    } catch {
      setOperationError(`${target.label} authorization could not be started.`);
    }
  }, []);

  const handleDisconnect = useCallback(
    async (platformSlug: string) => {
      if (!isConnectable(platformSlug)) return;
      const target = CONNECTABLE[platformSlug];
      setOperationError('');
      setNotice('');
      setDisconnecting(true);
      try {
        const response = await apiClient.delete<{ disconnected: boolean }>(target.disconnectPath);
        setModal(null);
        await loadConnections();
        if (!response.disconnected) {
          setOperationError(
            `The ${target.label} connection changed before it could be disconnected. Review it and try again.`
          );
          return;
        }
        track('platform_disconnected', { platformName: target.label, totalPlatforms: 0 });
        setNotice(`${target.label} was disconnected.`);
      } catch {
        // Close the dialog so the error banner behind it is visible and not inert.
        setModal(null);
        setOperationError(`${target.label} could not be disconnected. Please try again.`);
      } finally {
        setDisconnecting(false);
      }
    },
    [loadConnections, track]
  );

  const disconnectTarget =
    modal?.type === 'disconnect' && isConnectable(modal.platformSlug)
      ? CONNECTABLE[modal.platformSlug]
      : null;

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

      <PendingNotice features={PLATFORM_SETUP_FEATURES} label="platform setup" />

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
          const connection = isConnectable(platform.slug)
            ? connections?.[platform.slug]
            : undefined;
          const isConnected = Boolean(connection?.connected);
          const requiresReconnect = connection?.status === 'expired';
          const requiresConfiguration =
            isConnectable(platform.slug) && connection?.configured === false;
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
                  {platform.slug === 'linkedin' ? (
                    <>
                      <strong>Profile:</strong> {connection.username}
                    </>
                  ) : (
                    <>
                      <strong>Handle:</strong> @{connection.username}
                    </>
                  )}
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
                        isComingSoon || !isConnectable(platform.slug) || requiresConfiguration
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
        title={`Disconnect ${disconnectTarget?.label ?? ''}?`}
        description={
          disconnectTarget
            ? `${disconnectTarget.disconnectNote}${
                disconnectTarget.sharedWith
                  ? ` This also disconnects ${disconnectTarget.sharedWith}, which shares the same Meta connection.`
                  : ''
              } Posts already scheduled to ${disconnectTarget.label} will fail until you reconnect.`
            : 'OmniPost will remove its stored connection.'
        }
        confirmLabel="Disconnect"
        destructive
        pending={disconnecting}
        onCancel={() => setModal(null)}
        onConfirm={() => modal && void handleDisconnect(modal.platformSlug)}
      />
    </>
  );
}

export default PlatformSettingsPage;
