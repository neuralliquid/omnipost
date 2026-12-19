import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Tasks',
  description: 'Track work items across your OmniPost content.',
};

export default function Layout({ children }: { readonly children: React.ReactNode }) {
  return children;
}
