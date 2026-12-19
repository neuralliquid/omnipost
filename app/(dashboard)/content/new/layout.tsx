import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Create content',
  description:
    'Write once, adapt for each platform, review, and publish or schedule from OmniPost.',
};

export default function Layout({ children }: { readonly children: React.ReactNode }) {
  return children;
}
