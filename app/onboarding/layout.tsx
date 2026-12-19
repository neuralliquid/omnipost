import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Get started',
  description: 'Set up OmniPost and connect your first platform.',
};

export default function Layout({ children }: { readonly children: React.ReactNode }) {
  return children;
}
