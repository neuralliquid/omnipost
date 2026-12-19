import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import TasksPage from '@/app/(dashboard)/tasks/page';

interface MockResponse {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}

function jsonResponse(status: number, body: unknown): Promise<MockResponse> {
  return Promise.resolve({ ok: status < 400, status, json: async () => body });
}

describe('Task board: Create Task dialog', () => {
  const originalFetch = global.fetch;
  let createReply: () => Promise<MockResponse>;

  beforeEach(() => {
    global.fetch = jest.fn((_url: string, init?: { method?: string }) =>
      init?.method === 'POST' ? createReply() : jsonResponse(200, { tasks: [] })
    ) as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    document.body.style.overflow = '';
  });

  async function openDialog() {
    render(<TasksPage />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Create Task' }));
    const dialog = screen.getByRole('dialog', { name: 'Create Task' });
    const form = dialog.querySelector('form');
    if (!form) throw new Error('Create Task form not found');
    return { dialog, form };
  }

  test('keeps the dialog open and shows why when the task is not created', async () => {
    createReply = () => jsonResponse(503, { error: 'Task management service is unavailable' });
    const { form } = await openDialog();

    await act(async () => {
      fireEvent.submit(form);
    });

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Task management service is unavailable'
    );
    expect(screen.getByRole('dialog', { name: 'Create Task' })).toBeInTheDocument();
  });

  test('closes and shows the new task once it is created', async () => {
    createReply = () =>
      jsonResponse(201, {
        task: {
          id: 't1',
          title: 'Write launch post',
          status: 'todo',
          priority: 'medium',
          projectId: 'p1',
          createdAt: '2026-12-18T00:00:00Z',
          updatedAt: '2026-12-18T00:00:00Z',
        },
      });
    const { form } = await openDialog();

    await act(async () => {
      fireEvent.submit(form);
    });

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText('Write launch post')).toBeInTheDocument();
  });

  test('the footer Create Task button submits the form in the dialog', async () => {
    const { form } = await openDialog();
    const createButton = screen.getByRole('button', { name: 'Create Task' });

    expect(createButton).toHaveAttribute('type', 'submit');
    expect((createButton as HTMLButtonElement).form).toBe(form);
  });

  test("doesn't send anything while required fields are empty", async () => {
    createReply = () => jsonResponse(201, {});
    await openDialog();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create Task' }));
    });

    const posts = (global.fetch as jest.Mock).mock.calls.filter(
      ([, init]) => (init as { method?: string } | undefined)?.method === 'POST'
    );
    expect(posts).toHaveLength(0);
    expect(screen.getByRole('dialog', { name: 'Create Task' })).toBeInTheDocument();
  });

  test('closes on Cancel', async () => {
    await openDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
