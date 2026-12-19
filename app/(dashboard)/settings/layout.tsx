import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Settings',
  description: 'Manage your OmniPost account and preferences.',
};

export default function Layout({ children }: { readonly children: React.ReactNode }) {
  return children;
}
