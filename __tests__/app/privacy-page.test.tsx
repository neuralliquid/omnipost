import { render, screen } from '@testing-library/react';
import PrivacyPage from '@/app/(marketing)/privacy/page';

describe('Privacy policy', () => {
  it('names the company that runs OmniPost and how to reach it', () => {
    render(<PrivacyPage />);
    expect(screen.getByRole('heading', { name: 'Who we are' })).toBeInTheDocument();
    expect(screen.getByText(/Celladore Systems Group \(Pty\) Ltd/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'jurie@celladoresystems.com' })).toHaveAttribute(
      'href',
      'mailto:jurie@celladoresystems.com'
    );
  });

  it('says what OmniPost does with LinkedIn information', () => {
    render(<PrivacyPage />);
    expect(screen.getByRole('heading', { name: 'LinkedIn' })).toBeInTheDocument();
    expect(
      screen.getByText(/We do not use information from LinkedIn for advertising, sales/)
    ).toBeInTheDocument();
  });
});
