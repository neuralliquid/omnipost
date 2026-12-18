import type { Metadata } from 'next';
import Link from 'next/link';
import { SUPPORT_EMAIL } from '@/lib/config/support';
import styles from '@/styles/Privacy.module.css';

export const metadata: Metadata = {
  title: 'Contact | OmniPost',
  description: 'How to reach the OmniPost team for support, privacy requests and feedback.',
  alternates: { canonical: '/contact' },
};

export default function ContactPage() {
  return (
    <article className={styles.page}>
      <div className={styles.container}>
        <header className={styles.header}>
          <p className={styles.eyebrow}>Support</p>
          <h1>Contact us</h1>
          <p className={styles.intro}>
            OmniPost is in private preview, so a real person reads every message.
          </p>
        </header>

        <section>
          <h2>Email</h2>
          {SUPPORT_EMAIL ? (
            <p>
              Write to <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> for help with your
              account, a post that did not publish, a platform connection, feedback, or a request
              about your data.
            </p>
          ) : (
            <p>
              A support address has not been configured for this deployment. Privacy requests can be
              sent to the address in our <Link href="/privacy">Privacy Policy</Link>.
            </p>
          )}
        </section>

        <section>
          <h2>What helps us help you</h2>
          <ul>
            <li>The email address on your account.</li>
            <li>
              The platform and roughly when the post was scheduled, if it is about publishing.
            </li>
            <li>What you expected, and what happened instead.</li>
          </ul>
          <p>Please never email passwords or access tokens.</p>
        </section>

        <section>
          <h2>More</h2>
          <p>
            <Link href="/terms">Terms of Service</Link> ·{' '}
            <Link href="/privacy">Privacy Policy</Link>
          </p>
        </section>
      </div>
    </article>
  );
}
