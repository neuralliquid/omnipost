import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, jest, test } from '@jest/globals';
import { useConfirm } from '../../components/ui/useConfirm';

function Harness({ onResult }: { onResult: (value: boolean) => void }) {
  const { confirm, dialog } = useConfirm();
  return (
    <>
      <button
        type="button"
        onClick={async () =>
          onResult(await confirm({ title: 'Delete "Q3"?', description: 'Gone for good.' }))
        }
      >
        ask
      </button>
      {dialog}
    </>
  );
}

describe('useConfirm', () => {
  test('resolves true when confirmed, naming the item in the dialog', async () => {
    const onResult = jest.fn();
    render(<Harness onResult={onResult} />);
    fireEvent.click(screen.getByText('ask'));
    expect(await screen.findByRole('dialog', { name: 'Delete "Q3"?' })).not.toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    });
    expect(onResult).toHaveBeenCalledWith(true);
  });

  test('resolves false when cancelled', async () => {
    const onResult = jest.fn();
    render(<Harness onResult={onResult} />);
    fireEvent.click(screen.getByText('ask'));
    await screen.findByRole('dialog');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    });
    expect(onResult).toHaveBeenCalledWith(false);
  });
});
