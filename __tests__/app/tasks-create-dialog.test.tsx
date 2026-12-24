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

const PROJECTS = [
  { id: 'p1', name: 'Launch', status: 'active' },
  { id: 'p2', name: 'Last year', status: 'archived' },
];

describe('Task board: Create Task dialog', () => {
  const originalFetch = global.fetch;
  let createReply: () => Promise<MockResponse>;
  let projectsReply: () => Promise<MockResponse>;

  beforeEach(() => {
    projectsReply = () => jsonResponse(200, { projects: PROJECTS });
    global.fetch = jest.fn((url: string, init?: { method?: string }) => {
      if (init?.method === 'POST') return createReply();
      return url === '/api/tasks/projects' ? projectsReply() : jsonResponse(200, { tasks: [] });
    }) as unknown as typeof fetch;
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

  test('the Create Task button submits the form in the dialog', async () => {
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

  test('creates a task in a project picked from the loaded list', async () => {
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
    await openDialog();

    const project = screen.getByLabelText('Project *');
    await waitFor(() => expect(project).toHaveTextContent('Launch'));
    fireEvent.change(screen.getByLabelText('Title *'), { target: { value: 'Write launch post' } });
    fireEvent.change(project, { target: { value: 'p1' } });
    // The button, not form.submit: the browser only sends it once the required fields are filled.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create Task' }));
    });

    const post = (global.fetch as jest.Mock).mock.calls.find(
      ([, init]) => (init as { method?: string } | undefined)?.method === 'POST'
    );
    expect(JSON.parse((post?.[1] as { body: string }).body)).toMatchObject({
      title: 'Write launch post',
      projectId: 'p1',
    });
  });

  test("doesn't offer an archived project for new work", async () => {
    await openDialog();
    const field = screen.getByLabelText('Project *');

    await waitFor(() => expect(field).toHaveTextContent('Launch'));
    expect(field).not.toHaveTextContent('Last year');
  });

  test('says why there is nothing to pick and loads the projects again on request', async () => {
    projectsReply = () => jsonResponse(500, { error: 'The project list is down' });
    await openDialog();

    expect(await screen.findByRole('alert')).toHaveTextContent('The project list is down');

    projectsReply = () => jsonResponse(200, { projects: PROJECTS });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Project *')).toHaveTextContent('Launch');
  });

  test('explains an empty project list', async () => {
    projectsReply = () => jsonResponse(200, { projects: [] });
    await openDialog();

    expect(await screen.findByText(/There are no open projects yet/)).toBeInTheDocument();
  });
});
