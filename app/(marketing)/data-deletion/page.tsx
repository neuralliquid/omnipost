import type { Metadata } from 'next';
import Link from 'next/link';
import { PRIVACY_EMAIL } from '@/lib/config/company';
import styles from '@/styles/Privacy.module.css';

export const metadata: Metadata = {
  title: 'Data Deletion',
  description: 'How to remove OmniPost’s access to your social accounts and delete your data.',
};

export default function DataDeletionPage() {
  return (
    <article className={styles.page}>
      <div className={styles.container}>
        <header className={styles.header}>
          <p className={styles.eyebrow}>Legal</p>
          <h1>Data Deletion</h1>
          <p className={styles.intro}>
            You can remove OmniPost&apos;s access to your social accounts at any time, and ask us to
            delete your OmniPost account and the data we hold about you.
          </p>
        </header>

        <section>
          <h2>Disconnect a social account</h2>
          <p>
            In OmniPost, open Settings, then Platform Connections, and choose Disconnect next to the
            account. OmniPost stops posting to it and removes the sign-in it stored for that
            account.
          </p>
          <p>You can also remove OmniPost from the platform itself:</p>
          <ul>
            <li>
              <strong>Facebook:</strong> Settings and privacy, then Settings, then Business
              integrations or Apps and websites, and remove OmniPost.
            </li>
            <li>
              <strong>Instagram:</strong> Settings, then Apps and websites, and remove OmniPost.
            </li>
            <li>
              <strong>LinkedIn, TikTok and X:</strong> remove OmniPost from the connected apps in
              your account settings on each platform.
            </li>
          </ul>
        </section>

        <section>
          <h2>Delete your OmniPost account and data</h2>
          <p>
            Email <a href={`mailto:${PRIVACY_EMAIL}`}>{PRIVACY_EMAIL}</a> from the address you use
            with OmniPost and ask us to delete your account. We will confirm the request, delete
            your account, your campaigns and posts, your uploaded images and videos, and the
            sign-ins stored for your connected accounts, and tell you when it is done. Some records
            may be kept where the law requires it.
          </p>
        </section>

        <section>
          <h2>More information</h2>
          <p>
            Our <Link href="/privacy">Privacy Policy</Link> explains what we collect and how we use
            it.
          </p>
        </section>
      </div>
    </article>
  );
}
