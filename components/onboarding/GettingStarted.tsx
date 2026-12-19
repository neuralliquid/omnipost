'use client';

import Link from 'next/link';
import { useGettingStarted } from '@/hooks/useGettingStarted';
import type { GettingStartedItem, GettingStartedProgress } from '@/lib/onboarding/getting-started';
import styles from '@/styles/GettingStarted.module.css';

const STATUS_LABEL: Record<GettingStartedItem['status'], string> = {
  done: 'Done',
  next: 'Do this next',
  todo: 'Later',
  unknown: 'Could not check',
};

function ItemView({ item }: { readonly item: GettingStartedItem }) {
  const isNext = item.status === 'next';
  return (
    <li
      className={`${styles.item} ${isNext ? styles.itemNext : ''} ${
        item.status === 'done' ? styles.itemDone : ''
      }`}
    >
      <div className={styles.itemHead}>
        <h3 className={styles.itemTitle}>
          {item.title}
          {item.optional && <span className={styles.optional}> (optional)</span>}
        </h3>
        <span className={`${styles.status} ${styles[`status_${item.status}`]}`}>
          {STATUS_LABEL[item.status]}
        </span>
      </div>
      {item.status !== 'done' && (
        <>
          <p className={styles.guidance}>{item.guidance}</p>
          {item.note && <p className={styles.note}>{item.note}</p>}
          <Link
            href={item.cta.href}
            className={isNext ? styles.ctaPrimary : styles.cta}
            aria-label={`${item.cta.label}: ${item.title}`}
          >
            {item.cta.label}
          </Link>
        </>
      )}
    </li>
  );
}

export function GettingStartedView({ progress }: { readonly progress: GettingStartedProgress }) {
  if (progress.complete) {
    return (
      <section className={styles.panel} aria-labelledby="getting-started-title">
        <h2 id="getting-started-title" className={styles.title}>
          You&rsquo;re set up
        </h2>
        <p className={styles.summary}>
          You have connected a platform, published content and started a campaign and a series.
        </p>
        <ul className={styles.list}>
          {progress.items
            .filter(item => item.optional && item.status !== 'done')
            .map(item => (
              <ItemView key={item.id} item={item} />
            ))}
        </ul>
      </section>
    );
  }

  return (
    <section className={styles.panel} aria-labelledby="getting-started-title">
      <div className={styles.header}>
        <h2 id="getting-started-title" className={styles.title}>
          Get started with OmniPost
        </h2>
        <p className={styles.progressText}>
          {progress.doneCount} of {progress.requiredCount} done
        </p>
      </div>
      <progress
        className={styles.progress}
        value={progress.doneCount}
        max={progress.requiredCount}
        aria-label="Getting started progress"
      />
      <ol className={styles.list}>
        {progress.items.map(item => (
          <ItemView key={item.id} item={item} />
        ))}
      </ol>
    </section>
  );
}

/** Dashboard panel: what to do next, from setup through your first campaign and series. */
export function GettingStarted() {
  const { progress } = useGettingStarted();
  if (!progress) return null;
  return <GettingStartedView progress={progress} />;
}

export default GettingStarted;
