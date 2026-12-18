import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Content',
  description: 'Your drafts, scheduled posts and published content in OmniPost.',
};

export default function Layout({ children }: { readonly children: React.ReactNode }) {
  return children;
}
