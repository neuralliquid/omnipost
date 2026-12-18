/**
 * Setup steps page
 *
 * Lists the manual steps that campaign features depend on, with their status.
 * "Still pending" notices elsewhere in the app link to the steps here by anchor.
 */

'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useSetupSteps } from '@/hooks/useSetupSteps';
import type { SetupStepView } from '@/lib/setup/steps';
import styles from '@/styles/Setup.module.css';

const STATUS_LABEL: Record<SetupStepView['status'], string> = {
  done: 'Done',
  pending: 'Still pending',
  outside: 'Done outside OmniPost',
};

function badgeClass(status: SetupStepView['status']): string {
  if (status === 'done') return `${styles.badge} ${styles.badgeDone}`;
  if (status === 'outside') return `${styles.badge} ${styles.badgeOutside}`;
  return `${styles.badge} ${styles.badgePending}`;
}

function StepCard({ step }: { readonly step: SetupStepView }) {
  return (
    <section id={step.id} className={styles.step} aria-labelledby={`${step.id}-title`}>
      <div className={styles.stepHeader}>
        <h3 id={`${step.id}-title`} className={styles.stepTitle}>
          {step.title}
        </h3>
        <span className={badgeClass(step.status)}>{STATUS_LABEL[step.status]}</span>
      </div>
      <p className={styles.meta}>
        {step.owner === 'admin' ? 'Done by an administrator' : 'Done by you'}
      </p>
      <p className={styles.why}>{step.why}</p>
      {step.status !== 'done' && (
        <ol className={styles.steps}>
          {step.steps.map(item => (
            <li key={item}>{item}</li>
          ))}
        </ol>
      )}
      <div className={styles.links}>
        {step.inAppLink && <Link href={step.inAppLink.href}>{step.inAppLink.label}</Link>}
        {step.externalLink && (
          <a href={step.externalLink.href} target="_blank" rel="noopener noreferrer">
            {step.externalLink.label}
          </a>
        )}
      </div>
    </section>
  );
}

function StepGroup({
  title,
  steps,
}: {
  readonly title: string;
  readonly steps: readonly SetupStepView[];
}) {
  if (steps.length === 0) return null;
  return (
    <div className={styles.group}>
      <h2>{title}</h2>
      {steps.map(step => (
        <StepCard key={step.id} step={step} />
      ))}
    </div>
  );
}

export default function SetupPage() {
  const { steps, isLoading, error } = useSetupSteps();

  const [adminOpen, setAdminOpen] = useState(false);

  // A link such as /setup#ai-import must reveal its step even though administrator steps are
  // collapsed, then scroll to it, because the browser could not scroll to a hidden element.
  useEffect(() => {
    if (isLoading) return;
    const reveal = () => {
      const id = decodeURIComponent(globalThis.location.hash.slice(1));
      if (!id) return;
      const step = steps.find(item => item.id === id);
      if (step?.owner === 'admin') setAdminOpen(true);
      globalThis.requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView());
    };
    reveal();
    globalThis.addEventListener('hashchange', reveal);
    return () => globalThis.removeEventListener('hashchange', reveal);
  }, [isLoading, steps]);

  if (isLoading) return <LoadingSpinner />;

  const open = steps.filter(step => step.status === 'pending');
  const yours = open.filter(step => step.owner === 'member');
  const admin = open.filter(step => step.owner === 'admin');
  const finished = steps.filter(step => step.status !== 'pending');

  return (
    <div className={styles.page}>
      <h1>Setup steps</h1>
      <p className={styles.intro}>
        Some features need a one-time step outside OmniPost. The steps you can do yourself come
        first; the rest need an administrator. Features that depend on a pending step show a
        &ldquo;Still pending&rdquo; notice that links here.
      </p>
      {error && <p role="alert">{error}</p>}

      <StepGroup title={`Do these yourself (${yours.length})`} steps={yours} />

      {admin.length > 0 && (
        <details
          className={styles.adminGroup}
          open={adminOpen}
          onToggle={event => setAdminOpen(event.currentTarget.open)}
        >
          <summary>
            <h2 className={styles.adminHeading}>Ask your administrator ({admin.length})</h2>
          </summary>
          <p className={styles.intro}>
            These need access to the deployment, such as developer accounts and secrets. Send this
            list to whoever runs OmniPost for you.
          </p>
          {admin.map(step => (
            <StepCard key={step.id} step={step} />
          ))}
        </details>
      )}

      <StepGroup title="Done" steps={finished} />
    </div>
  );
}
