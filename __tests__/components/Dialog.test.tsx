import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, jest, test } from '@jest/globals';
import { ConfirmDialog } from '../../components/ui/Dialog';

function setup(overrides: Partial<React.ComponentProps<typeof ConfirmDialog>> = {}) {
  const onConfirm = jest.fn();
  const onCancel = jest.fn();
  render(
    <ConfirmDialog
      open
      title="Disconnect X?"
      description="Tokens will be removed."
      confirmLabel="Disconnect"
      destructive
      onConfirm={onConfirm}
      onCancel={onCancel}
      {...overrides}
    />
  );
  return { onConfirm, onCancel };
}

describe('ConfirmDialog', () => {
  test('is a labelled dialog with Cancel before the destructive action', () => {
    setup();
    const dialog = screen.getByRole('dialog', { name: 'Disconnect X?' });
    const buttons = dialog.querySelectorAll('button');
    expect(buttons[0].textContent).toBe('Cancel');
    expect(buttons[1].textContent).toBe('Disconnect');
  });

  test('confirm and cancel call their handlers', () => {
    const { onConfirm, onCancel } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  test('Escape cancels', () => {
    const { onCancel } = setup();
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  test('while pending both buttons are disabled and Escape does not dismiss', () => {
    const { onCancel } = setup({ pending: true });
    expect((screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).disabled).toBe(
      true
    );
    expect((screen.getByRole('button', { name: 'Working…' }) as HTMLButtonElement).disabled).toBe(
      true
    );
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(onCancel).not.toHaveBeenCalled();
  });
});
