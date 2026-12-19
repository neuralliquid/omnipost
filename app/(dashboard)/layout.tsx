/**
 * Dashboard Layout
 * Layout for authenticated dashboard pages with error boundary protection
 */

'use client';

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@/components/providers/AuthProvider';
import { loginUrlFor } from '@/lib/auth/post-login-redirect';
import ErrorBoundary from '@/components/ui/ErrorBoundary';
import Header from '@/components/ui/Header';
import styles from '@/styles/shared.module.css';

export default function DashboardLayout({ children }: { readonly children: React.ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (!isAuthenticated && !isLoading) {
      // Keep where the user was going so signing in lands them back there, not on the dashboard.
      router.replace(loginUrlFor(pathname ?? '/', globalThis.location?.search ?? ''));
    }
  }, [isAuthenticated, isLoading, router, pathname]);

  if (isLoading) {
    return (
      <>
        <Header />
        <main id="main-content" className={styles.container} tabIndex={-1}>
          <div role="status" aria-live="polite">
            Checking your session…
          </div>
        </main>
      </>
    );
  }

  if (!isAuthenticated) {
    // The effect above is redirecting; say so instead of rendering a blank page.
    return (
      <main id="main-content" className={styles.container} tabIndex={-1}>
        <div role="status" aria-live="polite">
          Redirecting to sign in…
        </div>
      </main>
    );
  }

  return (
    <>
      <Header />
      <main id="main-content" className={styles.container} tabIndex={-1}>
        <ErrorBoundary>{children}</ErrorBoundary>
      </main>
    </>
  );
}
