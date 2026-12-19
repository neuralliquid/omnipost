import styles from '@/styles/ComingSoon.module.css';

interface ComingSoonBadgeProps {
  readonly className?: string;
}

/** Marks a feature that is not built yet. Text, not colour alone, carries the meaning. */
export function ComingSoonBadge({ className }: ComingSoonBadgeProps) {
  return <span className={`${styles.badge} ${className ?? ''}`}>Coming soon</span>;
}

interface ComingSoonPanelProps {
  readonly title: string;
  readonly reason: string;
  readonly children?: React.ReactNode;
}

/** A calm, honest replacement for a screen that has nothing to show yet. */
export function ComingSoonPanel({ title, reason, children }: ComingSoonPanelProps) {
  return (
    <section className={styles.panel} aria-labelledby="coming-soon-title">
      <ComingSoonBadge />
      <h2 id="coming-soon-title" className={styles.panelTitle}>
        {title}
      </h2>
      <p className={styles.panelReason}>{reason}</p>
      {children}
    </section>
  );
}

export default ComingSoonBadge;
