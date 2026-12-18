/**
 * Not Found Page for App Router
 * Displayed when a page is not found (404)
 */

import Link from 'next/link';
import styles from '@/styles/StatusPage.module.css';

export default function NotFound() {
  return (
    <main id="main-content" className={styles.page} tabIndex={-1}>
      <div className={styles.card}>
        <div>
          <p className={styles.code} aria-hidden="true">
            404
          </p>
          <h1 className={styles.title}>Page not found</h1>
          <p className={styles.text}>
            Sorry, we couldn&apos;t find the page you&apos;re looking for.
          </p>
        </div>

        <div className={styles.actions}>
          <Link href="/" className={styles.primary}>
            Go home
          </Link>
          <Link href="/dashboard" className={styles.secondary}>
            Dashboard
          </Link>
        </div>

        <ul className={styles.links} aria-label="Other places to go">
          <li>
            <Link href="/content/new">Create content</Link>
          </li>
          <li>
            <Link href="/pricing">Pricing</Link>
          </li>
          <li>
            <Link href="/login">Log in</Link>
          </li>
          <li>
            <Link href="/contact">Contact us</Link>
          </li>
        </ul>
      </div>
    </main>
  );
}
