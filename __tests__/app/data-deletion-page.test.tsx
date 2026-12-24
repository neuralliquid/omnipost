import { render, screen } from '@testing-library/react';
import DataDeletionPage from '@/app/(marketing)/data-deletion/page';

describe('Data deletion page', () => {
  it('explains how to disconnect and how to ask for deletion', () => {
    render(<DataDeletionPage />);
    expect(screen.getByRole('heading', { level: 1, name: 'Data Deletion' })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Disconnect a social account' })
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'jurie@celladoresystems.com' })).toHaveAttribute(
      'href',
      'mailto:jurie@celladoresystems.com'
    );
    expect(screen.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute(
      'href',
      '/privacy'
    );
  });
});
