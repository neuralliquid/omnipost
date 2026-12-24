/**
 * Platform Connections Settings Page
 *
 * Every connectable platform uses a server-owned OAuth lifecycle. Tokens never enter
 * browser state. Facebook and Instagram share one Meta connection.
 */

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/components/providers/AuthProvider';
import { ConfirmDialog } from '@/components/ui/Dialog';
import { LinkedInPagePicker } from '@/components/platform/LinkedInPagePicker';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { platforms, platformConfigurations } from '@/lib/config/platforms';
import { apiClient, type ApiError } from '@/lib/api-client';
import type { PlatformCapacitySignals } from '@/lib/platforms/capacity';
import { platformOperationalProfiles } from '@/lib/platforms/operational-profiles';
import { useAnalytics } from '@/hooks/useAnalytics';
import { PendingNotice } from '@/components/setup/PendingNotice';
import type { SetupFeature } from '@/lib/setup/steps';
import {
  CONNECTABLE,
  outcomeErrorMessage,
  OUTCOME_TARGETS,
  isConnectable,
  startPlatformConnect,
  takeConnectReturnPath,
  type ConnectablePlatform,
} from '@/lib/platforms/connect-targets';
import styles from '@/styles/PlatformSettings.module.css';

interface PlatformConnection {
  platform: ConnectablePlatform;
  connected: boolean;
  configured: boolean;
  status: 'connected' | 'needs_page' | 'expired' | 'revoked';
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
    'linkedin-page': 'in',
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
    'linkedin-page': styles.iconLinkedin,
    twitter: styles.iconTwitter,
    tiktok: styles.iconTiktok,
    pinterest: styles.iconPinterest,
  };
  return map[slug] ?? '';
}

const settingsPlatforms = platforms.filter(platform => platform.slug !== 'custom-channel');

const PLATFORM_SETUP_FEATURES: readonly SetupFeature[] = [
  'linkedin',
  'facebook',
  'instagram',
  'tiktok',
  'media',
];

export function PlatformSettingsPage() {
  const { isAuthenticated, isLoading, user } = useAuth();
  // Setup notes, provider costs and test surfaces are for whoever runs OmniPost, not clients.
  const isAdmin = user?.role === 'admin';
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

  // Strict Mode runs effects twice in development; the return path is read once, so the
  // outcome must be handled once too or the second run would land on Platform Connections.
  const outcomeHandled = useRef(false);

  useEffect(() => {
    if (outcomeHandled.current) return;
    let handled = false;
    const outcomes = new URLSearchParams();
    for (const { label, outcomeParam, codeParam } of OUTCOME_TARGETS) {
      const outcome = searchParams.get(outcomeParam);
      if (!outcome) continue;
      handled = true;
      outcomes.set(outcomeParam, outcome);
      const code = codeParam ? searchParams.get(codeParam) : null;
      if (codeParam && code) outcomes.set(codeParam, code);
      if (outcome === 'success' || outcome === 'connected') {
        track('platform_connected', { platformName: label });
      } else if (outcome === 'choose_page') {
        setNotice(`You're signed in to LinkedIn. Choose the Page to post as on the ${label} card.`);
      } else {
        const message = outcomeErrorMessage(outcome, label, code);
        if (message) setOperationError(message);
      }
    }
    if (!handled) return;
    outcomeHandled.current = true;
    // A connect started from onboarding goes back there with its outcome.
    const returnTo = takeConnectReturnPath();
    router.replace(returnTo ? `${returnTo}?${outcomes.toString()}` : '/settings/platforms');
  }, [router, searchParams, track]);

  const handleConnect = useCallback(async (platformSlug: string) => {
    if (!isConnectable(platformSlug)) return;
    setOperationError('');
    try {
      await startPlatformConnect(platformSlug);
    } catch {
      setOperationError(`${CONNECTABLE[platformSlug].label} authorization could not be started.`);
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
      } catch (error) {
        // Close the dialog so the error banner behind it is visible and not inert.
        setModal(null);
        const { code, message } = error as Partial<ApiError>;
        setOperationError(
          code === 'SIGN_IN_REQUIRED' && message
            ? message
            : `${target.label} could not be disconnected. Please try again.`
        );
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

      {isAdmin && <PendingNotice features={PLATFORM_SETUP_FEATURES} label="platform setup" />}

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
          // A connection made earlier stays visible, so it can always be removed.
          if (
            platform.hiddenUntilConfigured &&
            !connection?.configured &&
            (!connection || connection.status === 'revoked')
          ) {
            return null;
          }
          const needsPage = connection?.status === 'needs_page';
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
                <div
                  className={`${styles.platformIcon} ${getIconColorClass(platform.slug)}`}
                  aria-hidden="true"
                >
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
                      ? isAdmin
                        ? 'Configuration Required'
                        : 'Not Available Yet'
                      : requiresReconnect
                        ? 'Reconnect Required'
                        : isConnected
                          ? 'Connected'
                          : needsPage
                            ? 'Choose a Page'
                            : 'Not Connected'}
                </span>
              </div>

              {connection?.username && (
                <div className={styles.connectedInfo}>
                  {platform.slug === 'linkedin' ? (
                    <>
                      <strong>Profile:</strong> {connection.username}
                    </>
                  ) : platform.slug === 'linkedin-page' ? (
                    <>
                      <strong>Page:</strong> {connection.username}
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

              {capacitySignal?.billingState === 'blocked' && (
                <div className={styles.capacityBlocked} role="status">
                  <strong>Publishing blocked</strong>
                  <span>{capacitySignal.message}</span>
                </div>
              )}

              {isAdmin && operationalProfile && (
                <details className={styles.operationalDetails}>
                  <summary className={styles.detailLabel}>Setup details (admin)</summary>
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
                  <div className={styles.providerReference}>
                    <a href={operationalProfile.referenceUrl} target="_blank" rel="noreferrer">
                      {operationalProfile.referenceLabel}
                    </a>
                    <span>Verified {operationalProfile.verifiedAt}</span>
                  </div>
                </details>
              )}

              {platform.slug === 'linkedin-page' &&
                connection?.configured &&
                (isConnected || needsPage) && (
                  <LinkedInPagePicker
                    key={connection.status}
                    needsPage={needsPage}
                    onSelected={name => {
                      setNotice(`Posts to LinkedIn Page now go to ${name}.`);
                      void loadConnections();
                    }}
                  />
                )}

              <div className={styles.cardActions}>
                {isConnected || needsPage ? (
                  <button
                    type="button"
                    className={`${styles.connectButton} ${styles.connectButtonDanger}`}
                    onClick={() => setModal({ type: 'disconnect', platformSlug: platform.slug })}
                  >
                    Disconnect <span className="sr-only">{platform.name}</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className={`${styles.connectButton} ${styles.connectButtonPrimary}`}
                      onClick={() => void handleConnect(platform.slug)}
                      disabled={
                        isComingSoon || !isConnectable(platform.slug) || requiresConfiguration
                      }
                    >
                      {isComingSoon ? 'Coming Soon' : requiresReconnect ? 'Reconnect' : 'Connect'}{' '}
                      <span className="sr-only">{platform.name}</span>
                    </button>
                    {requiresReconnect && (
                      <button
                        type="button"
                        className={`${styles.connectButton} ${styles.connectButtonDanger}`}
                        onClick={() =>
                          setModal({ type: 'disconnect', platformSlug: platform.slug })
                        }
                      >
                        Remove <span className="sr-only">{platform.name}</span>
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
