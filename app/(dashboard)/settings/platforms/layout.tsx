import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Platform connections',
  description: 'Connect and manage the social platforms OmniPost publishes to.',
};

export default function Layout({ children }: { readonly children: React.ReactNode }) {
  return children;
}
