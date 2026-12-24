/**
 * Task Projects API Route
 * GET - List the baton projects a task can belong to
 */

import { NextRequest, NextResponse } from 'next/server';
import { RateLimitPresets } from '@/app/api/_utils/rateLimit';
import { checkAuthAndRateLimit, withErrorHandling } from '@/app/api/_utils/middleware';
import { listProjects, BatonUnavailableError } from '@/lib/integrations/baton';

/**
 * GET /api/tasks/projects
 * Feeds the project filter and the required Project field on the task board
 */
export const GET = withErrorHandling(async (request: Request) => {
  const nextRequest = request as NextRequest;

  const checkError = await checkAuthAndRateLimit(
    nextRequest,
    '/api/tasks/projects',
    RateLimitPresets.GENERAL
  );
  if (checkError) return checkError;

  try {
    const projects = await listProjects();
    return NextResponse.json({
      projects: projects.map(({ id, name, status }) => ({ id, name, status })),
    });
  } catch (error: unknown) {
    if (error instanceof BatonUnavailableError) {
      return NextResponse.json(
        { error: 'Task management service is unavailable', projects: [] },
        { status: 503 }
      );
    }
    throw error;
  }
});
