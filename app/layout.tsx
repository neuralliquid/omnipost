/**
 * Root Layout for App Router
 * This layout wraps all pages in the app/ directory
 */

import type { Metadata, Viewport } from 'next';
import '../styles/globals.css';
import { SeedDataProvider } from '@/components/providers/SeedDataProvider';
import { AuthProvider } from '@/components/providers/AuthProvider';
import { ToastProvider } from '@/components/ui';
import { StructuredData } from '@/components/StructuredData';

// Font configuration using CSS custom properties
// Note: Google Fonts (Inter) can be enabled when network access is available
// by importing { Inter } from 'next/font/google' and using inter.variable/className
const fontConfig = {
  variable: '--font-inter',
  className: 'font-sans',
};

// The deployed host differs per environment (omnipost.dev, omnipost.celladoresystems.com), so the
// base URL comes from config. Canonical URLs are deliberately not set here: a root-level canonical
// would make every page claim the home page as its canonical.
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://omnipost.dev';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    template: '%s | OmniPost',
    default: 'OmniPost — Publish Everywhere, Manage Anywhere',
  },
  description:
    'AI-powered multi-platform content publishing. Create once, publish to every social network, blog, and newsletter. Schedule, format, and analyze — all from one dashboard.',
  keywords: [
    'content publishing',
    'social media management',
    'multi-platform publishing',
    'content scheduling',
    'AI content tools',
    'cross-platform posting',
    'social media automation',
    'content creation',
    'blog publishing',
    'newsletter management',
    'omnipost',
  ],
  authors: [{ name: 'OmniPost Team' }],
  creator: 'OmniPost',
  publisher: 'OmniPost',
  robots: {
    index: true,
    follow: true,
  },
  openGraph: {
    type: 'website',
    locale: 'en_US',
    siteName: 'OmniPost',
    title: 'OmniPost — Publish Everywhere, Manage Anywhere',
    description:
      'AI-powered multi-platform content publishing. Create once, publish to every social network, blog, and newsletter.',
    url: SITE_URL,
    images: [
      {
        url: '/og-image.png',
        width: 1200,
        height: 630,
        alt: 'OmniPost — AI-powered multi-platform content publishing',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    site: '@omnipost',
    title: 'OmniPost — Publish Everywhere, Manage Anywhere',
    description:
      'AI-powered multi-platform content publishing. Create once, publish to every social network, blog, and newsletter.',
    images: ['/og-image.png'],
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#0a0a0a' },
  ],
};

export default function RootLayout({ children }: { readonly children: React.ReactNode }) {
  return (
    <html lang="en" className={fontConfig.variable} suppressHydrationWarning>
      <head>
        <link rel="icon" href="/favicon.ico" sizes="any" />
        <StructuredData />
      </head>
      <body className={`${fontConfig.className} min-h-screen bg-background font-sans antialiased`}>
        {/* Skip to main content for accessibility */}
        <a href="#main-content" className="skip-link">
          Skip to main content
        </a>

        {/* Main content area with providers */}
        <ToastProvider>
          <AuthProvider>
            <SeedDataProvider>
              <div className="relative flex min-h-screen flex-col">{children}</div>
            </SeedDataProvider>
          </AuthProvider>
        </ToastProvider>
      </body>
    </html>
  );
}
