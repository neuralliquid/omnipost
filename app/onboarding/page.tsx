/**
 * Onboarding Page
 * 3-step guided onboarding: Connect platforms, create first post, success.
 */

'use client';

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/components/providers/AuthProvider';
import Header from '@/components/ui/Header';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useAnalytics } from '@/hooks/useAnalytics';
import { useStepFocus } from '@/hooks/useStepFocus';
import { apiClient } from '@/lib/api-client';
import { platforms as platformCatalog } from '@/lib/config/platforms';
import {
  CONNECTABLE,
  outcomeErrorMessage,
  OUTCOME_TARGETS,
  isConnectable,
  startPlatformConnect,
} from '@/lib/platforms/connect-targets';
import styles from '@/styles/Onboarding.module.css';

interface Platform {
  id: string;
  name: string;
  description: string;
  icon: string;
  connected: boolean;
  comingSoon: boolean;
  /** False when OmniPost has no app keys for the platform, so its login can't start. */
  available: boolean;
  /** The account name the platform reported, once connected. */
  username?: string;
}

const PLATFORM_ICONS: Record<string, string> = {
  facebook: 'f',
  instagram: 'ig',
  linkedin: 'in',
  twitter: 'X',
  tiktok: 'Tt',
};

/** What each card says it publishes, in the words a client would use. */
const PLATFORM_DESCRIPTIONS: Record<string, string> = {
  facebook: 'Posts to a Facebook Page you manage',
  instagram: 'Posts to an Instagram business or creator account',
  linkedin: 'Posts to your LinkedIn profile',
  twitter: 'Posts to your X account',
  tiktok: 'Posts videos to your TikTok account',
};

const ONBOARDING_PLATFORMS = ['facebook', 'instagram', 'linkedin', 'twitter', 'tiktok'];

const INITIAL_PLATFORMS: Platform[] = platformCatalog
  .filter(platform => ONBOARDING_PLATFORMS.includes(platform.slug))
  .map(platform => ({
    id: platform.slug,
    name: platform.name,
    description: PLATFORM_DESCRIPTIONS[platform.slug] ?? platform.description ?? '',
    icon: PLATFORM_ICONS[platform.slug] ?? platform.name.charAt(0),
    connected: false,
    comingSoon: Boolean(platform.comingSoon),
    available: true,
  }));

const STEP_LABELS = ['Connect', 'Draft', 'Done'];

function iconClass(id: string): string {
  const map: Record<string, string | undefined> = {
    facebook: styles.iconFacebook,
    instagram: styles.iconInstagram,
    linkedin: styles.iconLinkedin,
    twitter: styles.iconX,
    tiktok: styles.iconTiktok,
  };
  return map[id] ?? '';
}

const TOTAL_STEPS = 3;

/** Says what the button does, or why it does nothing, since this name replaces the row's text. */
function connectLabel(platform: Platform): string {
  if (platform.comingSoon) return `${platform.name}: coming soon`;
  if (!platform.available) return `${platform.name}: not available yet`;
  if (platform.connected) return `${platform.name}: connected`;
  return `Connect ${platform.name}`;
}

function PlatformStatus({
  platform,
  connecting,
}: {
  readonly platform: Platform;
  readonly connecting: boolean;
}) {
  if (platform.comingSoon) return <span className={styles.statusMuted}>Coming soon</span>;
  if (!platform.available) return <span className={styles.statusMuted}>Not available yet</span>;
  if (platform.connected) {
    return (
      <span className={styles.statusConnected}>
        <span aria-hidden="true">&#10003;</span> Connected
      </span>
    );
  }
  if (connecting)
    return <span className={styles.statusMuted}>Opening {platform.name}&hellip;</span>;
  return <span className={styles.connectButton}>Connect</span>;
}

function StepConnectPlatforms({
  platforms,
  onToggleConnect,
  connectingId,
  error,
}: {
  readonly platforms: Platform[];
  readonly onToggleConnect: (id: string) => void;
  readonly connectingId: string | null;
  readonly error?: string;
}) {
  const connectedCount = platforms.filter(platform => platform.connected).length;
  return (
    <>
      <h1 className={styles.stepTitle}>Where do you post?</h1>
      <p className={styles.stepDescription}>
        Connect the accounts you want OmniPost to publish to. You&apos;ll sign in on each platform
        and come straight back here.
      </p>
      {error && (
        <p className={styles.connectError} role="alert">
          {error}
        </p>
      )}
      <ul className={styles.platformList}>
        {platforms.map(platform => {
          const disabled =
            platform.comingSoon ||
            !platform.available ||
            platform.connected ||
            connectingId !== null;
          return (
            <li key={platform.id}>
              <button
                type="button"
                className={`${styles.platformRow} ${
                  platform.connected ? styles.platformRowConnected : ''
                }`}
                onClick={() => onToggleConnect(platform.id)}
                aria-label={connectLabel(platform)}
                aria-busy={connectingId === platform.id}
                disabled={disabled}
              >
                <span
                  className={`${styles.platformIcon} ${iconClass(platform.id)}`}
                  aria-hidden="true"
                >
                  {platform.icon}
                </span>
                <span className={styles.platformText}>
                  <span className={styles.platformName}>{platform.name}</span>
                  <span className={styles.platformDescription}>
                    {platform.connected && platform.username
                      ? `Connected as ${platform.username}`
                      : platform.description}
                  </span>
                </span>
                <PlatformStatus platform={platform} connecting={connectingId === platform.id} />
              </button>
            </li>
          );
        })}
      </ul>
      <p className={styles.stepHint}>
        {connectedCount > 0
          ? `${connectedCount} connected. You can add more any time under Settings.`
          : 'Facebook and Instagram connect together through one Meta login.'}
      </p>
    </>
  );
}

function StepCreatePost({
  postContent,
  onPostChange,
  selectedPlatforms,
  onTogglePlatform,
  platforms,
  onBackToConnect,
}: {
  readonly postContent: string;
  readonly onPostChange: (value: string) => void;
  readonly selectedPlatforms: Set<string>;
  readonly onTogglePlatform: (id: string) => void;
  readonly platforms: Platform[];
  readonly onBackToConnect: () => void;
}) {
  const connected = platforms.filter(platform => platform.connected);
  return (
    <>
      <h1 className={styles.stepTitle}>Try a first draft</h1>
      <p className={styles.stepDescription}>
        Write something you&apos;d like to share. This is just practice, so nothing is posted or
        saved.
      </p>
      <textarea
        className={styles.postTextarea}
        placeholder="What would you like to share?"
        value={postContent}
        onChange={e => onPostChange(e.target.value)}
        aria-label="Post content"
        aria-describedby="onboarding-post-count"
      />
      <p id="onboarding-post-count" className={styles.characterCount}>
        {postContent.length} characters
      </p>
      <fieldset className={styles.platformCheckboxes}>
        <legend>Where would it go?</legend>
        {connected.length === 0 ? (
          <div className={styles.emptyConnections}>
            <p>Connect an account first to choose where this draft goes.</p>
            <button type="button" className={styles.linkButton} onClick={onBackToConnect}>
              Connect an account
            </button>
          </div>
        ) : (
          connected.map(platform => (
            <label key={platform.id} className={styles.checkboxLabel}>
              <input
                type="checkbox"
                checked={selectedPlatforms.has(platform.id)}
                onChange={() => onTogglePlatform(platform.id)}
              />
              {platform.name}
            </label>
          ))
        )}
      </fieldset>
    </>
  );
}

function StepSuccess({ platforms }: { readonly platforms: Platform[] }) {
  const connected = platforms.filter(platform => platform.connected);
  return (
    <div className={styles.successContainer}>
      <div className={styles.successIcon} aria-hidden="true">
        &#10003;
      </div>
      <h1 className={styles.stepTitle}>You&apos;re all set</h1>
      <p className={styles.successMessage}>
        {connected.length > 0
          ? `OmniPost can publish to ${connected.map(platform => platform.name).join(', ')}. Your dashboard is where you plan, write and schedule posts.`
          : 'Your dashboard is where you plan, write and schedule posts. Connect an account under Settings whenever you are ready to publish.'}
      </p>
    </div>
  );
}

function ProgressIndicator({ currentStep }: { readonly currentStep: number }) {
  return (
    <div
      className={styles.progressBar}
      role="group"
      aria-label={`Step ${currentStep} of ${TOTAL_STEPS}: ${STEP_LABELS[currentStep - 1]}`}
    >
      {Array.from({ length: TOTAL_STEPS }, (_, i) => {
        const stepNum = i + 1;
        let stepClass = styles.progressStep;
        if (stepNum === currentStep) {
          stepClass += ` ${styles.progressStepActive}`;
        } else if (stepNum < currentStep) {
          stepClass += ` ${styles.progressStepCompleted}`;
        }

        return (
          <React.Fragment key={stepNum}>
            {i > 0 && (
              <div
                className={`${styles.progressLine} ${stepNum <= currentStep ? styles.progressLineActive : ''}`}
              />
            )}
            <div className={styles.progressItem}>
              <div
                className={stepClass}
                aria-current={stepNum === currentStep ? 'step' : undefined}
              >
                {stepNum < currentStep ? '\u2713' : stepNum}
              </div>
              <span className={styles.progressLabel}>{STEP_LABELS[i]}</span>
            </div>
          </React.Fragment>
        );
      })}
    </div>
  );
}

export default function OnboardingPage() {
  const router = useRouter();
  const { isAuthenticated, isLoading } = useAuth();
  const { trackOnboardingStep } = useAnalytics({
    trackPageView: true,
  });
  const [step, setStep] = useState(1);
  const stepRef = useStepFocus(step);
  const [platforms, setPlatforms] = useState<Platform[]>(INITIAL_PLATFORMS);
  const [postContent, setPostContent] = useState('');
  const [selectedPlatforms, setSelectedPlatforms] = useState<Set<string>>(new Set());
  const [connectError, setConnectError] = useState('');
  const [connectingId, setConnectingId] = useState<string | null>(null);

  // Backing out of a platform login can restore this page from the back/forward cache with a
  // login still marked as opening, which would leave every Connect button disabled.
  useEffect(() => {
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setConnectingId(null);
    };
    globalThis.addEventListener('pageshow', handlePageShow);
    return () => globalThis.removeEventListener('pageshow', handlePageShow);
  }, []);

  // A platform login sends the browser back here with its outcome in the query string.
  useEffect(() => {
    const params = new URLSearchParams(globalThis.location?.search ?? '');
    let handled = false;
    for (const { label, outcomeParam, codeParam } of OUTCOME_TARGETS) {
      const outcome = params.get(outcomeParam);
      if (!outcome) continue;
      handled = true;
      const message = outcomeErrorMessage(outcome, label, codeParam ? params.get(codeParam) : null);
      if (message) setConnectError(message);
    }
    if (handled) router.replace('/onboarding');
  }, [router]);

  useEffect(() => {
    if (!isAuthenticated) return;
    void apiClient
      .get<{
        connections: Record<
          string,
          { connected: boolean; configured: boolean; status: string; username?: string } | undefined
        >;
      }>('/api/platforms/connections')
      .then(response => {
        const isReady = (slug: string) => {
          const connection = response.connections[slug];
          return Boolean(
            connection?.connected && connection.configured && connection.status === 'connected'
          );
        };
        setPlatforms(current =>
          current.map(platform => ({
            ...platform,
            connected: isReady(platform.id),
            available: response.connections[platform.id]?.configured !== false,
            username: response.connections[platform.id]?.username,
          }))
        );
        // Keep every restored choice whose platform is ready to publish.
        setSelectedPlatforms(current => new Set([...current].filter(isReady)));
      })
      .catch(() => {
        setPlatforms(current => current.map(platform => ({ ...platform, connected: false })));
        setSelectedPlatforms(new Set());
      });
  }, [isAuthenticated]);

  // Restore progress from sessionStorage on mount
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem('onboarding-progress');
      if (saved) {
        const data = JSON.parse(saved) as {
          step: number;
          postContent: string;
          selectedPlatforms: string[];
        };
        if (data.step) setStep(data.step);
        if (data.postContent) setPostContent(data.postContent);
        if (data.selectedPlatforms) setSelectedPlatforms(new Set(data.selectedPlatforms));
      }
    } catch {
      // Ignore parse errors from corrupt sessionStorage data
    }
  }, []);

  // Redirect unauthenticated users to signup
  useEffect(() => {
    if (!isAuthenticated && !isLoading) {
      router.push('/signup');
    }
  }, [isAuthenticated, isLoading, router]);

  const handleToggleConnect = (platformId: string) => {
    const platform = platforms.find(item => item.id === platformId);
    if (!platform || platform.comingSoon || platform.connected || !platform.available) return;
    if (!isConnectable(platformId)) return;
    setConnectError('');
    setConnectingId(platformId);
    // Keep the onboarding step so the user lands back on it after the platform's login.
    saveProgress(step);
    startPlatformConnect(platformId, { returnTo: '/onboarding' }).catch(() => {
      setConnectingId(null);
      setConnectError(
        `${CONNECTABLE[platformId].label} login could not be started. Please try again.`
      );
    });
  };

  const handleTogglePlatform = (platformId: string) => {
    setSelectedPlatforms(prev => {
      const next = new Set(prev);
      if (next.has(platformId)) {
        next.delete(platformId);
      } else {
        next.add(platformId);
      }
      return next;
    });
  };

  const saveProgress = (nextStep: number) => {
    try {
      sessionStorage.setItem(
        'onboarding-progress',
        JSON.stringify({
          step: nextStep,
          postContent,
          selectedPlatforms: Array.from(selectedPlatforms),
        })
      );
    } catch {
      // Ignore sessionStorage write errors
    }
  };

  const handleNext = () => {
    const stepNames = ['connect-platforms', 'create-post', 'complete'];
    trackOnboardingStep(step, stepNames[step - 1] || 'unknown', false);

    if (step < TOTAL_STEPS) {
      const nextStep = step + 1;
      saveProgress(nextStep);
      setStep(nextStep);
    } else {
      sessionStorage.removeItem('onboarding-progress');
      router.push('/dashboard');
    }
  };

  const handleBack = () => {
    if (step <= 1) return;
    const previousStep = step - 1;
    saveProgress(previousStep);
    setStep(previousStep);
  };

  const handleSkip = () => {
    const stepNames = ['connect-platforms', 'create-post', 'complete'];
    trackOnboardingStep(step, stepNames[step - 1] || 'unknown', true);

    if (step < TOTAL_STEPS) {
      const nextStep = step + 1;
      saveProgress(nextStep);
      setStep(nextStep);
    } else {
      sessionStorage.removeItem('onboarding-progress');
      router.push('/dashboard');
    }
  };

  if (isLoading) {
    return (
      <>
        <Header />
        <main id="main-content" tabIndex={-1} className={styles.main}>
          <div className={styles.loadingContainer}>
            <LoadingSpinner size="lg" label="Loading..." />
          </div>
        </main>
      </>
    );
  }

  if (!isAuthenticated) {
    return null;
  }

  return (
    <>
      <Header />
      <main id="main-content" tabIndex={-1} className={styles.main}>
        <div className={styles.container}>
          <ProgressIndicator currentStep={step} />

          <div ref={stepRef}>
            {step === 1 && (
              <StepConnectPlatforms
                platforms={platforms}
                onToggleConnect={handleToggleConnect}
                connectingId={connectingId}
                error={connectError}
              />
            )}

            {step === 2 && (
              <StepCreatePost
                postContent={postContent}
                onPostChange={setPostContent}
                selectedPlatforms={selectedPlatforms}
                onTogglePlatform={handleTogglePlatform}
                platforms={platforms}
                onBackToConnect={handleBack}
              />
            )}

            {step === 3 && <StepSuccess platforms={platforms} />}
          </div>

          <div className={styles.buttonRow}>
            {step < TOTAL_STEPS ? (
              <>
                {step > 1 ? (
                  <button type="button" className={styles.skipButton} onClick={handleBack}>
                    Back
                  </button>
                ) : (
                  <button type="button" className={styles.skipButton} onClick={handleSkip}>
                    Skip for now
                  </button>
                )}
                <button type="button" className={styles.primaryButton} onClick={handleNext}>
                  Continue
                </button>
              </>
            ) : (
              <>
                <span />
                <button type="button" className={styles.primaryButton} onClick={handleNext}>
                  Go to Dashboard
                </button>
              </>
            )}
          </div>
        </div>
      </main>
    </>
  );
}
