/**
 * Content Creation Page
 * Multi-step flow: Write Content -> Platform Adaptation -> Schedule/Publish
 */

'use client';

import { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/components/providers/AuthProvider';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useAnalytics } from '@/hooks/useAnalytics';
import { useStepFocus } from '@/hooks/useStepFocus';
import { apiClient } from '@/lib/api-client';
import { platforms } from '@/lib/config/platforms';
import { DEFAULT_PLATFORM_CONFIGS } from '@/types/campaign';
import type { PostStatus } from '@/types/campaign';
import type { JobType } from '@/lib/scheduler/types';
import {
  loadStoredContent,
  upsertStoredContent,
  type StoredContent,
} from '@/lib/content/local-content';
import {
  describeSubmissionFailure,
  queueRemainingPlatforms,
  resolveSubmissionTime,
  SchedulerRejectedError,
  resolveSubmissionHashtags,
  submissionIdempotencyKey,
  type ContentSubmission,
  type PlatformSubmissionResult,
} from '@/lib/content/submission';
import { takeReviewHandoff } from '@/lib/content/review-handoff';
import {
  clearWorkInProgress,
  loadWorkInProgress,
  saveWorkInProgress,
} from '@/lib/content/work-in-progress';
import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';
import { AiAssist } from '@/components/ai/AiAssist';
import { formatHashtags, parseHashtags } from '@/lib/content/hashtags';
import styles from '@/styles/ContentCreate.module.css';

// ── Constants ───────────────────────────────────────────────────────────────

const STEPS = ['Write Content', 'Platform Adaptation', 'Schedule'] as const;
/** Character limits per platform slug */
const PLATFORM_CHAR_LIMITS: Record<string, number> = {
  twitter: 280,
  linkedin: 3000,
  'linkedin-page': 3000,
  facebook: 63206,
  instagram: 2200,
  tiktok: 2200,
  'custom-channel': 5000,
};

// ── Types ───────────────────────────────────────────────────────────────────

interface PlatformState {
  slug: string;
  name: string;
  enabled: boolean;
  connected: boolean;
  hashtags: string;
  comingSoon?: boolean;
  /** Not set up on this deployment, so it isn't listed. */
  hidden?: boolean;
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function generateId(): string {
  return `content_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function truncateContent(text: string, limit: number): string {
  if (text.length <= limit) return text;
  return text.slice(0, limit - 3) + '...';
}

function getCharColor(current: number, limit: number): 'green' | 'yellow' | 'red' {
  const ratio = current / limit;
  if (ratio <= 0.8) return 'green';
  if (ratio <= 1) return 'yellow';
  return 'red';
}

async function readErrorMessage(response: Response, fallback: string): Promise<string> {
  const errorBody = (await response.json().catch(() => ({}))) as {
    error?: string | { message?: string };
    message?: string;
  };
  if (typeof errorBody.error === 'string' && errorBody.error) return errorBody.error;
  if (typeof errorBody.error === 'object' && errorBody.error?.message) {
    return errorBody.error.message;
  }
  return errorBody.message || fallback;
}

// ── Component ───────────────────────────────────────────────────────────────

export function ContentCreatePage() {
  const { isAuthenticated, isLoading, user } = useAuth();
  const ownerId = user?.id ?? null;
  const router = useRouter();
  const { track, trackPostPublished, events } = useAnalytics();

  useEffect(() => {
    if (!isAuthenticated && !isLoading) {
      router.push('/login');
    }
  }, [isAuthenticated, isLoading, router]);

  // Step state
  const [currentStep, setCurrentStep] = useState(0);
  const stepRef = useStepFocus(currentStep);

  // One id for this piece of content: saving a draft twice updates it, and publishing turns
  // the same record into the published item instead of adding a copy.
  const [contentId, setContentId] = useState(generateId);
  const [savedSnapshot, setSavedSnapshot] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [handoffNotice, setHandoffNotice] = useState<string | null>(null);
  // Platform choices from restored work, applied once connections are known.
  const restoredChoicesRef = useRef<Record<string, boolean> | null>(null);

  // Step 1: Write Content
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [summary, setSummary] = useState('');
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [summarizing, setSummarizing] = useState(false);
  const [summarizeError, setSummarizeError] = useState<string | null>(null);

  // Step 2: Platform Adaptation
  const [platformStates, setPlatformStates] = useState<PlatformState[]>(() =>
    platforms
      .filter(p => p.slug !== 'custom-channel')
      .map(p => ({
        slug: p.slug,
        name: p.name,
        enabled: false,
        connected: false,
        hashtags: (DEFAULT_PLATFORM_CONFIGS[p.slug]?.defaultHashtags ?? []).join(', '),
        comingSoon: p.comingSoon,
        hidden: p.hiddenUntilConfigured,
      }))
  );

  const [connectionsError, setConnectionsError] = useState<string | null>(null);
  const [connectionsAttempt, setConnectionsAttempt] = useState(0);

  useEffect(() => {
    if (!isAuthenticated) return;

    setConnectionsError(null);
    void apiClient
      .get<{
        connections: Record<
          string,
          { connected: boolean; configured: boolean; status: string } | undefined
        >;
      }>('/api/platforms/connections')
      .then(response => {
        const isReady = (slug: string) => {
          const connection = response.connections[slug];
          return Boolean(
            connection?.connected && connection.configured && connection.status === 'connected'
          );
        };
        setPlatformStates(previous =>
          previous.map(platform => ({
            ...platform,
            connected: isReady(platform.slug),
            hidden: platform.hidden && !response.connections[platform.slug]?.configured,
            // Restored work keeps the platforms it had chosen, among those still connected.
            enabled:
              isReady(platform.slug) && (restoredChoicesRef.current?.[platform.slug] ?? true),
          }))
        );
      })
      .catch(() => {
        setPlatformStates(previous =>
          previous.map(platform => ({ ...platform, connected: false, enabled: false }))
        );
        setConnectionsError(
          'Could not check which platforms are connected, so none can be selected right now.'
        );
      });
  }, [isAuthenticated, connectionsAttempt]);

  // Step 3: Schedule
  const [scheduleMode, setScheduleMode] = useState<'now' | 'schedule'>('now');
  const [scheduledTime, setScheduledTime] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [platformResults, setPlatformResults] = useState<PlatformSubmissionResult[]>([]);
  // One submission keeps its content id and the jobs already queued, so a retry after a
  // partial failure queues only the platforms that failed, never a second copy of the rest.
  const submissionRef = useRef<ContentSubmission | null>(null);

  // ── Restoring work ──────────────────────────────────────────────────────
  // Browser Back cannot be stopped in the App Router, so work in progress is kept in this
  // tab and restored on return. Nothing is restored or saved until the account is known.
  const [workReady, setWorkReady] = useState(false);
  const [restoredNotice, setRestoredNotice] = useState<{ hasQueuedJobs: boolean } | null>(null);
  // True when this tab could not keep the unsaved work, so leaving by browser Back would lose it.
  const [autosaveFailed, setAutosaveFailed] = useState(false);
  const [copyNote, setCopyNote] = useState<string | null>(null);

  useEffect(() => {
    if (isLoading || workReady) return;
    const fromReview = new URLSearchParams(window.location.search).get('from') === 'review';
    // Content approved on the review page arrives here to be published for real, but only
    // for the account that reviewed it.
    const handoff = fromReview ? takeReviewHandoff(ownerId) : null;
    const work = handoff ? null : loadWorkInProgress(ownerId);

    if (handoff) {
      setTitle(handoff.title);
      setBody(handoff.body);
      setHandoffNotice(
        handoff.imageUrl
          ? 'Loaded from review. Nothing is published yet. The generated image is not attached: this page publishes text only.'
          : 'Loaded from review. Nothing is published yet: choose platforms and publish below.'
      );
    } else if (work) {
      const choices = Object.fromEntries(work.platforms.map(p => [p.slug, p]));
      restoredChoicesRef.current = Object.fromEntries(work.platforms.map(p => [p.slug, p.enabled]));
      submissionRef.current = work.submission;
      setContentId(work.contentId);
      setTitle(work.title);
      setBody(work.body);
      setSummary(work.summary);
      setScheduleMode(work.scheduleMode);
      setScheduledTime(work.scheduledTime);
      setCurrentStep(work.currentStep);
      setPlatformStates(previous =>
        previous.map(platform => {
          const saved = choices[platform.slug];
          return saved
            ? {
                ...platform,
                hashtags: saved.hashtags,
                enabled: platform.connected && saved.enabled,
              }
            : platform;
        })
      );
      setRestoredNotice({
        hasQueuedJobs: Object.keys(work.submission?.jobIds ?? {}).length > 0,
      });
    }
    setWorkReady(true);
  }, [isLoading, ownerId, workReady]);

  // ── Derived values ──────────────────────────────────────────────────────

  const enabledPlatforms = useMemo(() => platformStates.filter(p => p.enabled), [platformStates]);
  const shownPlatforms = platformStates.filter(p => !p.hidden);

  const [titleTouched, setTitleTouched] = useState(false);
  const [bodyTouched, setBodyTouched] = useState(false);
  const titleMissing = title.trim().length === 0;
  const bodyMissing = body.trim().length === 0;
  const canProceedStep1 = !titleMissing && !bodyMissing;
  const canProceedStep2 = enabledPlatforms.length > 0;
  const nextBlockedReason =
    currentStep === 0 && !canProceedStep1
      ? 'Add a title and some content to continue.'
      : currentStep === 1 && !canProceedStep2
        ? 'Include at least one connected platform to continue.'
        : null;
  const canPublish =
    enabledPlatforms.length > 0 &&
    (scheduleMode === 'now' || (scheduleMode === 'schedule' && scheduledTime.length > 0));

  // Unsaved work: anything typed that differs from the last saved draft or publish.
  const workSnapshot = useMemo(
    () =>
      JSON.stringify({
        title,
        body,
        summary,
        platforms: platformStates.map(p => [p.slug, p.enabled, p.hashtags]),
      }),
    [title, body, summary, platformStates]
  );
  const hasWork = title.trim().length > 0 || body.trim().length > 0;
  const isDirty = hasWork && workSnapshot !== savedSnapshot;
  useUnsavedChangesGuard(isDirty);

  // Keep unsaved work in this tab so leaving by browser Back loses nothing. Once it is saved
  // or published, the copy is removed.
  useEffect(() => {
    if (!workReady || !ownerId) return;
    if (!isDirty) {
      clearWorkInProgress();
      setAutosaveFailed(false);
      return;
    }
    const kept = saveWorkInProgress({
      ownerId,
      contentId,
      title,
      body,
      summary,
      platforms: platformStates.map(p => ({
        slug: p.slug,
        enabled: p.enabled,
        hashtags: p.hashtags,
      })),
      scheduleMode,
      scheduledTime,
      currentStep,
      submission: submissionRef.current,
      savedAt: new Date().toISOString(),
    });
    setAutosaveFailed(!kept);
  }, [
    workReady,
    ownerId,
    isDirty,
    contentId,
    title,
    body,
    summary,
    platformStates,
    scheduleMode,
    scheduledTime,
    currentStep,
    platformResults,
  ]);

  // When the tab can't keep the work, offer a copy so it can be kept somewhere else.
  const copyWork = useCallback(async () => {
    const text = [title, summary, body].filter(part => part.trim().length > 0).join('\n\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopyNote('Copied. Paste it somewhere safe before leaving this page.');
    } catch {
      setCopyNote('This browser would not copy the text. Select it and copy it by hand.');
    }
  }, [title, summary, body]);

  const discardRestoredWork = useCallback(() => {
    clearWorkInProgress();
    restoredChoicesRef.current = null;
    submissionRef.current = null;
    setContentId(generateId());
    setTitle('');
    setBody('');
    setSummary('');
    setScheduleMode('now');
    setScheduledTime('');
    setCurrentStep(0);
    setPlatformResults([]);
    setPublishError(null);
    setRestoredNotice(null);
    setPlatformStates(previous =>
      previous.map(platform => ({
        ...platform,
        enabled: platform.connected,
        hashtags: (DEFAULT_PLATFORM_CONFIGS[platform.slug]?.defaultHashtags ?? []).join(', '),
      }))
    );
  }, []);

  // ── Handlers ────────────────────────────────────────────────────────────

  const handleSummarize = useCallback(async () => {
    if (!body.trim()) return;
    setSummarizing(true);
    setSummarizeError(null);
    try {
      const response = await fetch('/api/summarize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText: body }),
      });
      if (!response.ok) {
        setSummarizeError(
          `Could not summarize: ${await readErrorMessage(response, `request failed (${response.status})`)}`
        );
        return;
      }
      const data = (await response.json().catch(() => ({}))) as { summary?: unknown };
      if (typeof data.summary !== 'string' || !data.summary.trim()) {
        setSummarizeError('Could not summarize: the AI service returned no summary.');
        return;
      }
      setSummary(data.summary);
      setSummaryOpen(true);
      track(events.FEATURE_USED, { featureName: 'ai_summarize', context: 'content_create' });
    } catch {
      setSummarizeError('Could not summarize: the AI service could not be reached.');
    } finally {
      setSummarizing(false);
    }
  }, [body, track, events]);

  const togglePlatform = useCallback((slug: string) => {
    setPlatformStates(prev =>
      prev.map(p =>
        p.slug === slug && !p.comingSoon && p.connected ? { ...p, enabled: !p.enabled } : p
      )
    );
  }, []);

  const updateHashtags = useCallback((slug: string, value: string) => {
    setPlatformStates(prev => prev.map(p => (p.slug === slug ? { ...p, hashtags: value } : p)));
  }, []);

  const saveDraft = useCallback(() => {
    if (!hasWork) {
      setSaveError('Add a title or some text before saving a draft.');
      return;
    }
    const now = new Date().toISOString();
    const draft: StoredContent = {
      id: contentId,
      title,
      body,
      summary,
      platforms: platformStates,
      status: 'pending',
      scheduledTime: '',
      createdAt: now,
      updatedAt: now,
    };
    if (!upsertStoredContent(draft, ownerId)) {
      setSaveError(
        'This browser would not save the draft (storage may be full or blocked). Copy your text somewhere safe before leaving.'
      );
      return;
    }
    setSaveError(null);
    setSavedSnapshot(workSnapshot);
    track(events.POST_CREATED, {
      platformCount: enabledPlatforms.length,
      platformNames: enabledPlatforms.map(p => p.name),
      status: 'draft',
    });
    router.push('/content');
  }, [
    hasWork,
    ownerId,
    contentId,
    title,
    body,
    summary,
    platformStates,
    workSnapshot,
    enabledPlatforms,
    track,
    events,
    router,
  ]);

  const handlePublish = useCallback(async () => {
    setPublishing(true);
    setPublishError(null);
    const status: PostStatus = scheduleMode === 'now' ? 'queued' : 'scheduled';
    if (!submissionRef.current) {
      submissionRef.current = { contentId, jobIds: {} };
    }
    const submission = submissionRef.current;
    // Retries reuse the first resolved time, so the scheduler sees the same request again.
    const time = resolveSubmissionTime(submission, scheduleMode, scheduledTime);

    try {
      // Queue each enabled platform not already queued by this submission
      const result = await queueRemainingPlatforms(submission, enabledPlatforms, async platform => {
        const charLimit = PLATFORM_CHAR_LIMITS[platform.slug] ?? 5000;
        const adaptedText = truncateContent(body, charLimit);
        const hashtags = resolveSubmissionHashtags(submission, platform.slug, () => [
          ...parseHashtags(platform.hashtags).tags,
        ]);

        const jobPayload = {
          type: 'standalone' as JobType,
          contentId,
          platformId: platform.slug,
          content: {
            text: adaptedText,
            hashtags: hashtags.length > 0 ? hashtags : undefined,
          },
          scheduledTime: time,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          // The scheduler returns the existing job for a repeated key, so a retry after a
          // lost response never queues this platform twice.
          idempotencyKey: submissionIdempotencyKey(contentId, platform.slug),
        };

        const response = await fetch('/api/scheduler', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(jobPayload),
        });

        if (response.status === 409) {
          throw new SchedulerRejectedError(
            'a different version of this post is already queued for this platform. Check the Content list before trying again'
          );
        }
        if (!response.ok) {
          const message = await readErrorMessage(
            response,
            `Scheduler rejected the request (${response.status})`
          );
          // A 4xx answer is a refusal. A 5xx answer may come after the job was stored, so
          // its outcome stays unknown and a retry (same key) is the safe way to find out.
          throw response.status < 500
            ? new SchedulerRejectedError(message)
            : new Error(`the scheduler had a problem (${response.status}): ${message}`);
        }

        const payload = (await response.json()) as { job?: { id?: string } };
        if (!payload.job?.id) throw new Error('Scheduler did not return a job ID');
        return payload.job.id;
      });
      setPlatformResults(result.platformResults);
      if (result.failures.length > 0) throw new Error(describeSubmissionFailure(result));
      const schedulerJobIds = result.jobIds;

      // Keep a record so the Content list can follow each platform's job.
      const now = new Date().toISOString();
      const record: StoredContent = {
        id: contentId,
        title,
        body,
        summary,
        platforms: platformStates,
        status,
        scheduledTime: time,
        createdAt: now,
        updatedAt: now,
        schedulerJobIds,
      };
      if (!upsertStoredContent(record, ownerId)) {
        // Keep the unsaved-work guard on: this record exists nowhere else in the browser.
        setSaveError(
          'Every platform is queued, but this browser would not save the record, so it will not show in your Content list.'
        );
        return;
      }
      setSavedSnapshot(workSnapshot);

      trackPostPublished(
        enabledPlatforms.map(p => p.name),
        loadStoredContent(ownerId).length <= 1
      );
      track(events.POST_CREATED, {
        platformCount: enabledPlatforms.length,
        platformNames: enabledPlatforms.map(p => p.name),
        status,
      });

      submissionRef.current = null;
      router.push('/content');
    } catch (error) {
      setPublishError(error instanceof Error ? error.message : 'Failed to queue the post');
    } finally {
      setPublishing(false);
    }
  }, [
    ownerId,
    contentId,
    scheduleMode,
    scheduledTime,
    enabledPlatforms,
    body,
    title,
    summary,
    platformStates,
    workSnapshot,
    track,
    trackPostPublished,
    events,
    router,
  ]);

  // ── Render helpers ──────────────────────────────────────────────────────

  function renderProgressBar() {
    return (
      <ol className={styles.progressBar} aria-label="Creation steps">
        {STEPS.map((label, i) => {
          const stepState = i < currentStep ? 'completed' : i === currentStep ? 'active' : '';
          return (
            <li key={label} aria-current={i === currentStep ? 'step' : undefined}>
              {i > 0 && (
                <div
                  className={`${styles.progressConnector} ${i <= currentStep ? styles.active : ''}`}
                />
              )}
              <div className={`${styles.progressStep} ${stepState ? styles[stepState] : ''}`}>
                <span className={styles.stepNumber} aria-hidden="true">
                  {i < currentStep ? '\u2713' : i + 1}
                </span>
                <span>
                  {label}
                  {i < currentStep && <span className="sr-only"> (done)</span>}
                </span>
              </div>
            </li>
          );
        })}
      </ol>
    );
  }

  function renderStep1() {
    return (
      <div className={styles.stepCard}>
        <h2 className={styles.stepTitle}>Write Your Content</h2>

        <div className={styles.fieldGroup}>
          <label htmlFor="content-title" className={styles.label}>
            Title <span aria-hidden="true">*</span>
          </label>
          <input
            id="content-title"
            type="text"
            className={styles.input}
            placeholder="Enter a title for your content"
            value={title}
            required
            aria-required="true"
            aria-invalid={titleTouched && titleMissing}
            aria-describedby={titleTouched && titleMissing ? 'content-title-error' : undefined}
            onChange={e => setTitle(e.target.value)}
            onBlur={() => setTitleTouched(true)}
          />
          {titleTouched && titleMissing && (
            <p id="content-title-error" className={styles.fieldError} role="alert">
              Enter a title.
            </p>
          )}
          <AiAssist
            operation="suggest-title"
            text={body}
            label="Suggest a title"
            emptyHint="Write the body first"
            onAccept={setTitle}
          />
        </div>

        <div className={styles.fieldGroup}>
          <label htmlFor="content-body" className={styles.label}>
            Body (Markdown supported) <span aria-hidden="true">*</span>
          </label>
          <textarea
            id="content-body"
            className={styles.textarea}
            placeholder="Write your content here... Markdown formatting is supported."
            value={body}
            required
            aria-required="true"
            aria-invalid={bodyTouched && bodyMissing}
            aria-describedby={bodyTouched && bodyMissing ? 'content-body-error' : undefined}
            onChange={e => setBody(e.target.value)}
            onBlur={() => setBodyTouched(true)}
          />
          {bodyTouched && bodyMissing && (
            <p id="content-body-error" className={styles.fieldError} role="alert">
              Write some content to publish.
            </p>
          )}
          <span className={styles.charCount}>{body.length} characters</span>
        </div>

        <div className={styles.aiRow}>
          <button
            type="button"
            className={styles.aiButton}
            onClick={handleSummarize}
            disabled={!body.trim() || summarizing}
          >
            {summarizing ? 'Summarizing...' : 'AI Summarize'}
          </button>
        </div>
        {summarizeError ? (
          <p className={styles.inlineError} role="alert">
            {summarizeError}
          </p>
        ) : null}
        <AiAssist
          operation="improve-draft"
          text={body}
          label="Improve my draft"
          onAccept={setBody}
        />

        {summary && (
          <div className={styles.summarySection}>
            <button
              type="button"
              className={styles.summaryToggle}
              onClick={() => setSummaryOpen(!summaryOpen)}
              aria-expanded={summaryOpen}
            >
              <span>AI Summary</span>
              <span aria-hidden="true">{summaryOpen ? '\u25B2' : '\u25BC'}</span>
            </button>
            {summaryOpen && <div className={styles.summaryContent}>{summary}</div>}
          </div>
        )}
      </div>
    );
  }

  function renderStep2() {
    return (
      <div className={styles.stepCard}>
        <h2 className={styles.stepTitle}>Platform Adaptation</h2>
        {connectionsError ? (
          <div className={styles.publishError} role="alert">
            <div className={styles.inlineActions}>
              <span>{connectionsError}</span>
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={() => setConnectionsAttempt(attempt => attempt + 1)}
              >
                Check again
              </button>
            </div>
          </div>
        ) : null}
        <div className={styles.platformList}>
          {shownPlatforms.map(platform => {
            const charLimit = PLATFORM_CHAR_LIMITS[platform.slug] ?? 5000;
            const adapted = truncateContent(body, charLimit);
            const charUsed = Math.min(body.length, charLimit);
            const color = getCharColor(body.length, charLimit);
            const fillPercent = Math.min((body.length / charLimit) * 100, 100);
            const isComingSoon = platform.comingSoon;
            const isDisconnected = !isComingSoon && !platform.connected;

            return (
              <div
                key={platform.slug}
                className={`${styles.platformCard} ${!platform.enabled ? styles.excluded : ''} ${
                  isComingSoon ? styles.comingSoonCard : ''
                }`}
              >
                <div className={styles.platformCardHeader}>
                  <div className={styles.platformTitle}>
                    <span className={styles.platformName}>{platform.name}</span>
                    {isComingSoon && <span className={styles.comingSoonBadge}>Coming Soon</span>}
                  </div>
                  <div className={styles.platformToggle}>
                    <span className={styles.toggleLabel}>
                      {isComingSoon
                        ? 'Unavailable'
                        : isDisconnected
                          ? 'Not connected'
                          : platform.enabled
                            ? 'Included'
                            : 'Excluded'}
                    </span>
                    <button
                      type="button"
                      className={`${styles.toggle} ${platform.enabled ? styles.toggleOn : ''}`}
                      onClick={() => togglePlatform(platform.slug)}
                      aria-label={
                        isComingSoon
                          ? `${platform.name} is coming soon`
                          : isDisconnected
                            ? `${platform.name} is not connected`
                            : `Include ${platform.name}`
                      }
                      role="switch"
                      aria-checked={platform.enabled}
                      disabled={isComingSoon || isDisconnected}
                    >
                      <span className={styles.toggleKnob} />
                    </button>
                  </div>
                </div>

                {platform.enabled && (
                  <div className={styles.platformCardBody}>
                    <div className={styles.adaptedPreview}>{adapted}</div>
                    {body.length > charLimit && (
                      <p className={styles.truncationWarning} role="status">
                        Your text is {body.length - charLimit} characters over {platform.name}
                        &apos;s {charLimit}-character limit, so it will be cut off and end with
                        &quot;...&quot;. Shorten it in step 1 to choose what is kept.
                      </p>
                    )}
                    {body.length > charLimit && (
                      <AiAssist
                        operation="adapt-for-platform"
                        text={body}
                        platform={platform.name}
                        characterLimit={charLimit}
                        label={`Shorten to fit ${platform.name}`}
                        onAccept={setBody}
                      />
                    )}

                    <div className={styles.fieldGroup} style={{ marginBottom: 0 }}>
                      <label htmlFor={`hashtags-${platform.slug}`} className={styles.label}>
                        Hashtags (comma-separated)
                      </label>
                      <input
                        id={`hashtags-${platform.slug}`}
                        type="text"
                        className={styles.hashtagInput}
                        placeholder="#hashtag1, #hashtag2"
                        value={platform.hashtags}
                        autoCapitalize="off"
                        autoCorrect="off"
                        spellCheck={false}
                        aria-describedby={
                          parseHashtags(platform.hashtags).dropped.length > 0
                            ? `hashtags-note-${platform.slug}`
                            : undefined
                        }
                        onChange={e => updateHashtags(platform.slug, e.target.value)}
                        // Tidy on leaving the field so what is shown is what will be posted.
                        onBlur={e => updateHashtags(platform.slug, formatHashtags(e.target.value))}
                      />
                      <AiAssist
                        operation="suggest-hashtags"
                        text={body}
                        platform={platform.name}
                        label="Suggest hashtags"
                        onAccept={suggestion => updateHashtags(platform.slug, suggestion)}
                      />
                      {parseHashtags(platform.hashtags).dropped.length > 0 && (
                        <p id={`hashtags-note-${platform.slug}`} className={styles.fieldHint}>
                          Ignoring {parseHashtags(platform.hashtags).dropped.join(' ')}: hashtags
                          can only contain letters, numbers and underscores.
                        </p>
                      )}
                    </div>

                    <div className={styles.charBar}>
                      <div className={styles.charBarTrack}>
                        <div
                          className={`${styles.charBarFill} ${styles[color]}`}
                          style={{ width: `${fillPercent}%` }}
                        />
                      </div>
                      <span className={styles.charBarLabel}>
                        {charUsed} / {charLimit}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  function renderStep3() {
    const platformNames = enabledPlatforms.map(p => p.name).join(', ');

    return (
      <div className={styles.stepCard}>
        <h2 className={styles.stepTitle}>Schedule or Publish</h2>

        <div className={styles.publishSummary}>
          Publishing to{' '}
          <strong>
            {enabledPlatforms.length} platform{enabledPlatforms.length !== 1 ? 's' : ''}
          </strong>
          {enabledPlatforms.length > 0 && <>: {platformNames}</>}
        </div>

        {publishError ? (
          <div className={styles.publishError} role="alert">
            {publishError.replace(/\.$/, '')}. Nothing was retried automatically. Pressing publish
            again only queues the platforms that failed.
          </div>
        ) : null}

        {platformResults.length > 0 ? (
          <ul className={styles.platformResults} aria-label="Result for each platform">
            {platformResults.map(result => (
              <li key={result.slug}>
                <span>{result.name}:</span>
                {result.status === 'queued' ? (
                  <span className={styles.resultQueued}>Queued</span>
                ) : result.status === 'unconfirmed' ? (
                  <span className={styles.resultUnconfirmed}>
                    Not confirmed ({result.error}). It may already be queued; trying again
                    won&apos;t post it twice.
                  </span>
                ) : (
                  <span className={styles.resultFailed}>Not queued ({result.error})</span>
                )}
              </li>
            ))}
          </ul>
        ) : null}

        <div className={styles.scheduleOptions}>
          <div className={styles.scheduleRow} role="radiogroup" aria-label="When to publish">
            <label>
              <input
                type="radio"
                name="scheduleMode"
                value="now"
                checked={scheduleMode === 'now'}
                onChange={() => setScheduleMode('now')}
              />{' '}
              Publish Now
            </label>

            <label>
              <input
                type="radio"
                name="scheduleMode"
                value="schedule"
                checked={scheduleMode === 'schedule'}
                onChange={() => setScheduleMode('schedule')}
              />{' '}
              Schedule for Later
            </label>
          </div>

          {scheduleMode === 'schedule' && (
            <div className={styles.fieldGroup}>
              <label htmlFor="schedule-time" className={styles.label}>
                Scheduled Date & Time
              </label>
              <input
                id="schedule-time"
                type="datetime-local"
                className={styles.dateTimeInput}
                value={scheduledTime}
                onChange={e => setScheduledTime(e.target.value)}
                min={new Date().toISOString().slice(0, 16)}
              />
            </div>
          )}
        </div>
      </div>
    );
  }

  // ── Auth guard ──────────────────────────────────────────────────────────

  if (isLoading) return <LoadingSpinner size="lg" label="Loading..." />;
  if (!isAuthenticated) return null;

  // ── Main render ─────────────────────────────────────────────────────────

  return (
    <div className={styles.page}>
      <h1 className={styles.pageTitle}>Create Content</h1>

      {handoffNotice ? (
        <div className={styles.notice} role="status">
          {handoffNotice}
        </div>
      ) : null}

      {restoredNotice ? (
        <div className={`${styles.notice} ${styles.inlineActions}`} role="status">
          <span>
            {restoredNotice.hasQueuedJobs
              ? 'Restored the work you left on this page. Some platforms were already queued, so publishing again only queues the rest.'
              : 'Restored the work you left on this page. Nothing new has been published.'}
          </span>
          {restoredNotice.hasQueuedJobs ? null : (
            <button type="button" className={styles.btnSecondary} onClick={discardRestoredWork}>
              Start fresh
            </button>
          )}
        </div>
      ) : null}

      {autosaveFailed && isDirty ? (
        <div className={`${styles.publishError} ${styles.inlineActions}`} role="alert">
          <span>
            This browser won&apos;t keep your unsaved work, so leaving with Back would lose it. Save
            a draft or copy your text before you leave.
          </span>
          <button type="button" className={styles.btnSecondary} onClick={copyWork}>
            Copy my text
          </button>
          {copyNote ? <span role="status">{copyNote}</span> : null}
        </div>
      ) : null}

      {saveError ? (
        <div className={styles.publishError} role="alert">
          {saveError}
        </div>
      ) : null}

      {renderProgressBar()}

      <div ref={stepRef}>
        {currentStep === 0 && renderStep1()}
        {currentStep === 1 && renderStep2()}
        {currentStep === 2 && renderStep3()}
      </div>

      <div className={styles.navButtons}>
        <div className={styles.navButtonsLeft}>
          {currentStep > 0 && (
            <button
              type="button"
              className={styles.btnSecondary}
              disabled={publishing}
              onClick={() => setCurrentStep(currentStep - 1)}
            >
              Back
            </button>
          )}
          {/* Off while publishing, so a finishing publish can't replace a newer saved draft. */}
          <button
            type="button"
            className={styles.btnSecondary}
            disabled={publishing}
            onClick={saveDraft}
          >
            Save Draft
          </button>
        </div>

        <div className={styles.navButtonsRight}>
          {nextBlockedReason && (
            <p id="next-blocked-reason" className={styles.fieldHint} role="status">
              {nextBlockedReason}
            </p>
          )}
          {currentStep < STEPS.length - 1 && (
            <button
              type="button"
              className={styles.btnPrimary}
              aria-describedby={nextBlockedReason ? 'next-blocked-reason' : undefined}
              disabled={
                (currentStep === 0 && !canProceedStep1) || (currentStep === 1 && !canProceedStep2)
              }
              onClick={() => setCurrentStep(currentStep + 1)}
            >
              Next
            </button>
          )}

          {currentStep === STEPS.length - 1 && (
            <button
              type="button"
              className={styles.btnSuccess}
              disabled={!canPublish || publishing}
              onClick={handlePublish}
            >
              {publishing ? 'Publishing...' : scheduleMode === 'now' ? 'Publish Now' : 'Schedule'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default ContentCreatePage;
