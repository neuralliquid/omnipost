'use client';

import Link from 'next/link';
import { useSetupSteps } from '@/hooks/useSetupSteps';
import {
  setupStepHref,
  setupStepsForFeature,
  type SetupFeature,
  type SetupStepView,
} from '@/lib/setup/steps';
import styles from '@/styles/Setup.module.css';

interface PendingNoticeViewProps {
  readonly steps: readonly SetupStepView[];
  readonly features: readonly SetupFeature[];
  readonly label?: string;
}

/** Lists the manual steps still pending for the given features, each linking to its setup step. */
export function PendingNoticeView({ steps, features, label }: PendingNoticeViewProps) {
  const pending = new Map<string, SetupStepView>();
  for (const feature of features) {
    for (const step of setupStepsForFeature(steps, feature)) pending.set(step.id, step);
  }
  if (pending.size === 0) return null;

  return (
    <div className={styles.notice} role="status">
      <p className={styles.noticeTitle}>Still pending{label ? `: ${label}` : ''}</p>
      <ul className={styles.noticeList}>
        {[...pending.values()].map(step => (
          <li key={step.id}>
            <Link href={setupStepHref(step.id)}>{step.title}</Link>
            {step.owner === 'admin' ? ' (administrator)' : ''}
          </li>
        ))}
      </ul>
    </div>
  );
}

interface PendingNoticeProps {
  readonly features: readonly SetupFeature[];
  readonly label?: string;
}

/** Loads setup status and shows a "Still pending" notice when a feature depends on a manual step. */
export function PendingNotice({ features, label }: PendingNoticeProps) {
  const { steps, isLoading } = useSetupSteps();
  if (isLoading) return null;
  return <PendingNoticeView steps={steps} features={features} label={label} />;
}

export default PendingNotice;
