/**
 * LoadingState Component Tests
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import LoadingState from '@/components/ui/LoadingState';

// Mock next/image
jest.mock('next/image', () => ({
  __esModule: true,
  default: (props: { alt: string }) => <img alt={props.alt} />,
}));

describe('LoadingState', () => {
  it('renders with default loading message', () => {
    render(<LoadingState />);
    expect(screen.getByText('Loading...')).toBeInTheDocument();
  });

  it('renders with custom message', () => {
    render(<LoadingState message="Please wait..." />);
    expect(screen.getByText('Please wait...')).toBeInTheDocument();
  });

  it('announces loading as a status and keeps the spinner image decorative', () => {
    render(<LoadingState />);
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.getByRole('presentation').getAttribute('alt')).toBe('');
  });

  it('applies custom className when provided', () => {
    const { container } = render(<LoadingState className="custom-loading" />);
    expect(container.firstChild).toHaveClass('custom-loading');
  });
});
