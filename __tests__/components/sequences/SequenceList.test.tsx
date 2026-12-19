import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { SequenceList } from '@/components/sequences/SequenceList';
import type { Sequence } from '@/types/sequence';

jest.mock('@/components/sequences/SequenceCard', () => ({
  SequenceCard: ({
    sequence,
    onToggleStatus,
    onDelete,
  }: {
    sequence: { name: string };
    onToggleStatus?: (s: unknown) => void;
    onDelete?: (s: unknown) => void;
  }) => (
    <div>
      <button type="button" onClick={() => onToggleStatus?.(sequence)}>
        Pause {sequence.name}
      </button>
      <button type="button" onClick={() => onDelete?.(sequence)}>
        Delete {sequence.name}
      </button>
    </div>
  ),
}));

interface MockResponse {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}

function makeSequence(id: string, name: string): Sequence {
  return {
    id,
    name,
    status: 'active',
    steps: [],
    metrics: { totalEnrolled: 0, repliedLeads: 0 },
  } as unknown as Sequence;
}

function deferred() {
  let resolve!: (value: MockResponse) => void;
  const promise = new Promise<MockResponse>(res => {
    resolve = res;
  });
  return { promise, resolve };
}

const ok = (body: unknown = {}): MockResponse => ({
  ok: true,
  status: 200,
  json: async () => body,
});
const failed = (): MockResponse => ({ ok: false, status: 500, json: async () => ({}) });

describe('SequenceList row actions', () => {
  const originalFetch = global.fetch;
  const sequences = [makeSequence('a', 'Welcome'), makeSequence('b', 'Follow-up')];
  let pending: Record<string, ReturnType<typeof deferred>>;

  beforeEach(() => {
    pending = {};
    global.fetch = jest.fn((url: string, init?: { method?: string }) => {
      const method = init?.method ?? 'GET';
      if (method === 'GET') return Promise.resolve(ok({ data: sequences }));
      const key = `${method} ${url}`;
      pending[key] = deferred();
      return pending[key].promise;
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    document.body.style.overflow = '';
  });

  const methodCalls = (method: string) =>
    (global.fetch as jest.Mock).mock.calls.filter(
      ([, init]) => (init as { method?: string } | undefined)?.method === method
    );

  test('pausing one sequence while another is pausing sends both requests', async () => {
    render(<SequenceList />);
    fireEvent.click(await screen.findByRole('button', { name: 'Pause Welcome' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pause Follow-up' }));

    expect(methodCalls('PATCH')).toHaveLength(2);

    // A second click on a row that is still busy is ignored.
    fireEvent.click(screen.getByRole('button', { name: 'Pause Welcome' }));
    expect(methodCalls('PATCH')).toHaveLength(2);
  });

  test('shows a failed pause instead of only logging it', async () => {
    render(<SequenceList />);
    fireEvent.click(await screen.findByRole('button', { name: 'Pause Welcome' }));

    await act(async () => {
      pending['PATCH /api/sequences/a'].resolve(failed());
    });

    expect(screen.getByRole('alert')).toHaveTextContent('"Welcome" could not be paused');
  });

  test('a list refresh does not drop a delete that is still running', async () => {
    render(<SequenceList />);
    fireEvent.click(await screen.findByRole('button', { name: 'Pause Welcome' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete Follow-up' }));

    const dialog = screen.getByRole('alertdialog', { name: 'Delete "Follow-up"?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete sequence' }));
    expect(within(dialog).getByRole('button', { name: 'Deleting…' })).toBeInTheDocument();

    // The pause finishes and the list reloads while the delete is still running.
    await act(async () => {
      pending['PATCH /api/sequences/a'].resolve(ok());
    });
    expect(screen.getByRole('alertdialog')).toBe(dialog);
    expect(within(dialog).getByRole('button', { name: 'Deleting…' })).toBeInTheDocument();

    await act(async () => {
      pending['DELETE /api/sequences/b'].resolve(failed());
    });
    expect(within(dialog).getByRole('alert')).toHaveTextContent('"Follow-up" could not be deleted');
    expect(methodCalls('DELETE')).toHaveLength(1);
  });
});
