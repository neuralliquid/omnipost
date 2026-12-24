import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUserId, isAuthenticated } from '@/app/api/_utils/auth';
import { createErrorResponse, Errors, withErrorHandling } from '@/app/api/_utils/errors';
import { RateLimitPresets, withRateLimit } from '@/app/api/_utils/rateLimit';
import { LinkedInRequestError } from '@/lib/platforms/linkedin/oauth';
import { isLinkedInPagesEnabled } from '@/lib/platforms/linkedin/pages';
import {
  getLinkedInPageChoices,
  selectLinkedInPage,
} from '@/lib/platforms/linkedin/page-repository';

const selectionSchema = z.object({ pageId: z.string().regex(/^\d{1,20}$/) }).strict();

const RECONNECT = 'Connect LinkedIn Page again, then choose a Page.';

async function signedInUser(): Promise<string | null> {
  return (await isAuthenticated()) ? getCurrentUserId() : null;
}

function linkedInUnavailable(error: unknown): NextResponse {
  if (!(error instanceof LinkedInRequestError)) throw error;
  console.warn('[LinkedIn Pages] Pages could not be read', { status: error.status });
  return createErrorResponse('LinkedIn could not list your Pages just now. Please try again.', 502);
}

/** The Pages the signed-in person may post as, and the one chosen now. */
export const GET = withRateLimit(
  withErrorHandling(async () => {
    const userId = await signedInUser();
    if (!userId) return Errors.unauthorized();
    if (!isLinkedInPagesEnabled()) {
      return Errors.badRequest('Posting to LinkedIn Pages is not available yet');
    }
    try {
      const choices = await getLinkedInPageChoices(userId);
      if (choices.state === 'disconnected') return Errors.conflict(RECONNECT);
      return NextResponse.json(
        { pages: choices.pages, selectedId: choices.selectedId },
        { headers: { 'Cache-Control': 'no-store, max-age=0' } }
      );
    } catch (error) {
      return linkedInUnavailable(error);
    }
  }),
  '/api/platforms/linkedin-page/pages',
  RateLimitPresets.GENERAL
);

/** Chooses the Page that new posts go to. */
export const PUT = withRateLimit(
  withErrorHandling(async (request: Request) => {
    const userId = await signedInUser();
    if (!userId) return Errors.unauthorized();
    if (!isLinkedInPagesEnabled()) {
      return Errors.badRequest('Posting to LinkedIn Pages is not available yet');
    }
    const parsed = selectionSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return Errors.badRequest('Choose one of your LinkedIn Pages');
    try {
      const selection = await selectLinkedInPage(userId, parsed.data.pageId);
      switch (selection.state) {
        case 'selected':
          return NextResponse.json({ page: selection.page });
        case 'disconnected':
          return Errors.conflict(RECONNECT);
        case 'not_allowed':
          return Errors.badRequest('LinkedIn says you can no longer post as that Page.');
        case 'in_use':
          return Errors.conflict('That Page is already connected to another OmniPost account.');
        case 'changed':
          return Errors.conflict('The connection changed. Reload the page and choose again.');
      }
    } catch (error) {
      return linkedInUnavailable(error);
    }
  }),
  '/api/platforms/linkedin-page/pages',
  RateLimitPresets.GENERAL
);
