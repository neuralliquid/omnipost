/**
 * Adding a Celladore Identity sign-in to the OmniPost account that is signed in.
 *
 * GET says which sign-ins can be added and which already are. POST starts adding one:
 * it seals the account into a link, and the person then has to sign in at the provider.
 * Nothing is matched by email, and sign-ins the account already has stay as they are.
 */
import { NextResponse } from 'next/server';
import { getVerifiedCurrentUserId } from '../../_utils/auth';
import { Errors, withErrorHandling } from '../../_utils/errors';
import { RateLimitPresets, withRateLimit } from '../../_utils/rateLimit';
import { getIdentityAuthorities } from '../../../../lib/auth/identity-authorities';
import { sealIdentityLink } from '../../../../lib/auth/identity-link';
import { getAvailableProviders } from '../../../../lib/auth/identity-provider';
import { getPublicOrigin } from '../../../../lib/auth/public-origin';
import { prisma } from '../../../../lib/db/prisma';

/** Providers whose sign-ins are checked closely enough to add to an account, and are up now. */
async function linkableProviders() {
  const strict = getIdentityAuthorities().filter(authority => authority.strict);
  if (strict.length === 0) return [];
  const ready = new Set((await getAvailableProviders()).map(provider => provider.id));
  return strict
    .filter(({ providerId }) => ready.has(providerId))
    .map(({ providerId, providerName }) => ({ id: providerId, name: providerName }));
}

async function handleList(): Promise<NextResponse> {
  const userId = await getVerifiedCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const providers = await linkableProviders();
  if (providers.length === 0 || !prisma) return NextResponse.json({ providers: [] });
  const linked = await prisma.externalIdentity.findMany({
    where: { userId, provider: { in: providers.map(({ id }) => id) } },
    select: { provider: true },
  });
  return NextResponse.json({
    providers: providers.map(provider => ({
      ...provider,
      linked: linked.some(identity => identity.provider === provider.id),
    })),
  });
}

async function handleStart(request: Request): Promise<NextResponse> {
  const userId = await getVerifiedCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const publicOrigin = getPublicOrigin(request, new URL(request.url));
  if (request.headers.get('origin') !== publicOrigin) {
    return Errors.forbidden('Start this from OmniPost');
  }

  const body = (await request.json().catch(() => null)) as { provider?: unknown } | null;
  const provider = (await linkableProviders()).find(({ id }) => id === body?.provider);
  if (!provider) return Errors.badRequest('That sign-in cannot be added now');

  const url = new URL(`/api/auth/callback/${provider.id}`, publicOrigin);
  url.searchParams.set('redirect', '/settings?identity=linked');
  url.searchParams.set(
    'link',
    sealIdentityLink(userId, {
      mismatchPath: '/settings?identity=mismatch',
      cancelledPath: '/settings',
    })
  );
  return NextResponse.json({ url: url.toString() });
}

export const GET = withErrorHandling(handleList);
export const POST = withRateLimit(
  withErrorHandling(async (request: Request) => handleStart(request)),
  '/api/auth/identity-link',
  RateLimitPresets.AUTH
);
