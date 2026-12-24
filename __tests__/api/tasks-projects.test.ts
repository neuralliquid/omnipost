import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const mockListProjects = jest.fn<() => Promise<unknown>>();
const mockCheck = jest.fn<() => Promise<Response | null>>();

class MockUnavailableError extends Error {}

jest.mock('../../lib/integrations/baton', () => ({
  listProjects: () => mockListProjects(),
  BatonUnavailableError: MockUnavailableError,
}));
jest.mock('../../app/api/_utils/middleware', () => ({
  checkAuthAndRateLimit: () => mockCheck(),
  withErrorHandling: (handler: unknown) => handler,
}));

// Required after the mocks above, so the route is built from them.
const { GET } = require('../../app/api/tasks/projects/route') as {
  GET: (request: Request) => Promise<Response>;
};

const request = { url: 'http://localhost:3000/api/tasks/projects' } as unknown as Request;

describe('GET /api/tasks/projects', () => {
  beforeEach(() => {
    mockListProjects.mockReset();
    mockCheck.mockReset().mockResolvedValue(null);
  });

  test('lists the projects a task can belong to, with only what the board needs', async () => {
    mockListProjects.mockResolvedValue([
      { id: 'p1', name: 'Launch', status: 'active', taskCount: 3, description: 'Internal notes' },
    ]);

    const response = await GET(request);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      projects: [{ id: 'p1', name: 'Launch', status: 'active' }],
    });
  });

  test('answers 503 while the task service is unavailable', async () => {
    mockListProjects.mockRejectedValue(new MockUnavailableError('off'));

    const response = await GET(request);

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ projects: [] });
  });

  test('asks for nothing when the caller is not signed in', async () => {
    mockCheck.mockResolvedValue(new Response(null, { status: 401 }));

    const response = await GET(request);

    expect(response.status).toBe(401);
    expect(mockListProjects).not.toHaveBeenCalled();
  });
});
