import type { NextRequest } from 'next/server';
import { withRateLimit } from '@/app/api/_utils/rateLimit';
import { serveMedia } from '@/lib/media/serve';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface RouteParams {
  params: Promise<{ path: string[] }>;
}

// Public on purpose: Instagram, Facebook and TikTok fetch post media from here.
// The limit leaves room for a campaign page full of previews and for platforms
// that fetch a video in many ranged requests.
const MEDIA_RATE_LIMIT = {
  maxRequests: 1200,
  windowMs: 15 * 60 * 1000,
  message: 'Too many media requests. Please try again later.',
};

async function handle(request: NextRequest, context: unknown): Promise<Response> {
  const { path } = await (context as RouteParams).params;
  return serveMedia(request, path ?? []);
}

/** GET /media/<blob name>: an uploaded image or video, read from private storage. */
export const GET = withRateLimit(handle, '/media', MEDIA_RATE_LIMIT);

export const HEAD = withRateLimit(handle, '/media', MEDIA_RATE_LIMIT);
