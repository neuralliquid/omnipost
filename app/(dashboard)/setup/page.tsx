/**
 * Setup steps page
 *
 * Lists the manual steps that campaign features depend on, with their status.
 * "Still pending" notices elsewhere in the app link to the steps here by anchor.
 */

'use client';

import Link from 'next/link';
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

export default function SetupPage() {
  const { steps, isLoading, error } = useSetupSteps();

  if (isLoading) return <LoadingSpinner />;

  const pending = steps.filter(step => step.status === 'pending');
  const rest = steps.filter(step => step.status !== 'pending');

  return (
    <div className={styles.page}>
      <h1>Setup steps</h1>
      <p className={styles.intro}>
        These steps happen outside OmniPost. Features that depend on a pending step show a
        &ldquo;Still pending&rdquo; notice that links here.
      </p>
      {error && <p role="alert">{error}</p>}
      {pending.length > 0 && (
        <div className={styles.group}>
          <h2>Still pending ({pending.length})</h2>
          {pending.map(step => (
            <StepCard key={step.id} step={step} />
          ))}
        </div>
      )}
      {rest.length > 0 && (
        <div className={styles.group}>
          <h2>Done</h2>
          {rest.map(step => (
            <StepCard key={step.id} step={step} />
          ))}
        </div>
      )}
    </div>
  );
}
