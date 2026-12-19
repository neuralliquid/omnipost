import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ErrorBanner } from '@/components/ui/ErrorBanner';

describe('ErrorBanner', () => {
  test('announces an error at once with its title and message', () => {
    render(<ErrorBanner title="Could not save" message="The server did not answer." />);

    const banner = screen.getByRole('alert');
    expect(banner).toHaveTextContent('Could not save');
    expect(banner).toHaveTextContent('The server did not answer.');
  });

  test('announces a warning politely', () => {
    render(<ErrorBanner variant="warning" message="These tasks may be out of date." />);

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('These tasks may be out of date.');
  });

  test('shows no buttons unless asked', () => {
    render(<ErrorBanner message="Failed" />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  test('dismisses', () => {
    const onDismiss = jest.fn();
    render(<ErrorBanner message="Failed" onDismiss={onDismiss} />);

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  test('shows a retry in progress until the returned promise settles', async () => {
    let finish!: () => void;
    const onRetry = jest.fn(
      () =>
        new Promise<void>(resolve => {
          finish = resolve;
        })
    );
    render(<ErrorBanner message="Failed" onRetry={onRetry} />);

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    const busy = screen.getByRole('button', { name: 'Trying again…' });
    expect(busy).toBeDisabled();

    // A second click while busy does nothing.
    fireEvent.click(busy);
    expect(onRetry).toHaveBeenCalledTimes(1);

    await act(async () => {
      finish();
    });
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
  });

  test('settles a failed retry too', async () => {
    let fail!: () => void;
    const onRetry = () =>
      new Promise<void>((_resolve, reject) => {
        fail = () => reject(new Error('still down'));
      });
    render(<ErrorBanner message="Failed" onRetry={onRetry} />);

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await act(async () => {
      fail();
    });
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
  });

  test('follows a retrying prop when the caller tracks it', () => {
    render(<ErrorBanner message="Failed" onRetry={jest.fn()} retrying />);
    expect(screen.getByRole('button', { name: 'Trying again…' })).toBeDisabled();
  });
});
