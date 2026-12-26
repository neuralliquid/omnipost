/**
 * GET /api/auth/callback/[provider]
 *
 * Starts and completes external identity provider callbacks.
 */

import { createHash, randomBytes } from 'crypto';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { createLogEntry, logToAuditTrail } from '../../../_utils/audit';
import { getVerifiedCurrentUserId } from '../../../_utils/auth';
import { Errors, withErrorHandling } from '../../../_utils/errors';
import { withRateLimit, RateLimitPresets } from '../../../_utils/rateLimit';
import { authService } from '../../../../../lib/auth/auth-service';
import {
  ExternalIdentityEmailConflictError,
  ExternalIdentityMismatchError,
  ExternalIdentityUnknownError,
  linkExternalUser,
  resolveExternalUser,
} from '../../../../../lib/auth/external-user';
import {
  canCreateAccounts,
  CELLADORE_PROVIDER_ID,
  getIdentityAuthority,
} from '../../../../../lib/auth/identity-authorities';
import { openIdentityLink } from '../../../../../lib/auth/identity-link';
import { IDENTITY_PROVIDER_COOKIE } from '../../../../../lib/auth/identity-provider-cookie';
import {
  handleAuthCallback,
  initiateExternalAuth,
} from '../../../../../lib/auth/identity-provider';
import type { LoginNotice } from '../../../../../lib/auth/login-notices';
import { getPublicOrigin } from '../../../../../lib/auth/public-origin';
import { isAcceptedCampaignToken } from '../../../../../lib/campaigns/token-format';
import { prisma } from '../../../../../lib/db/prisma';
import { recordAnalyticsEvents } from '../../../../../lib/analytics/repository';
import { savePersonSession } from '../../../../../lib/vault/person-session';

const OAUTH_STATE_COOKIE_PREFIX = 'oauth-state-';
const MAX_CAMPAIGN_TOKEN_LENGTH = 128;
const MAX_LINK_LENGTH = 2000;
const PLATFORM_CONNECTIONS_PATH = '/settings/platforms';

function isValidCampaignToken(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= MAX_CAMPAIGN_TOKEN_LENGTH &&
    isAcceptedCampaignToken(value)
  );
}

interface StoredOAuthState {
  state: string;
  redirect: string;
  codeVerifier: string;
  nonce?: string;
  campaignToken?: string;
  /** Sealed request to add this sign-in to the account that is already signed in. */
  link?: string;
}

function parseSafeRedirect(value: string, origin: string): string {
  try {
    const redirectUrl = new URL(value, origin);
    if (redirectUrl.origin !== origin) {
      return '/dashboard';
    }
    return `${redirectUrl.pathname}${redirectUrl.search}${redirectUrl.hash}`;
  } catch {
    return '/dashboard';
  }
}

function parseStoredOAuthState(value: string | undefined): StoredOAuthState | null {
  if (!value) {
    return null;
  }

  try {
    const parsed = JSON.parse(value) as Partial<StoredOAuthState>;
    if (
      typeof parsed.state !== 'string' ||
      typeof parsed.redirect !== 'string' ||
      typeof parsed.codeVerifier !== 'string'
    ) {
      return null;
    }
    return {
      state: parsed.state,
      redirect: parsed.redirect,
      codeVerifier: parsed.codeVerifier,
      nonce: typeof parsed.nonce === 'string' ? parsed.nonce : undefined,
      campaignToken: isValidCampaignToken(parsed.campaignToken) ? parsed.campaignToken : undefined,
      link: typeof parsed.link === 'string' ? parsed.link : undefined,
    };
  } catch {
    return null;
  }
}

/** The link, only when the account that asked for it is the one signed in now. */
async function openLinkAtStart(value: string) {
  const link = value.length <= MAX_LINK_LENGTH ? openIdentityLink(value) : null;
  return link && link.userId === (await getVerifiedCurrentUserId()) ? link : null;
}

/**
 * The link on the way back from Identity. A password sign-in's cookie is
 * SameSite=Strict, so the browser withholds it on that redirect; the account was
 * checked at the start. Someone else being signed in by now still stops it.
 */
async function openLinkOnReturn(value: string) {
  const link = openIdentityLink(value);
  const currentUserId = await getVerifiedCurrentUserId();
  return link && (currentUserId === null || currentUserId === link.userId) ? link : null;
}

function createCodeChallenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

async function handleCallback(
  request: Request,
  context?: { params: Promise<{ provider: string }> }
): Promise<NextResponse> {
  if (!context) {
    return Errors.badRequest('Missing route context');
  }

  const { provider } = await context.params;
  if (!provider || provider.length > 50) {
    return Errors.badRequest('Invalid provider');
  }

  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const publicOrigin = getPublicOrigin(request, url);
  const callbackUrl = new URL(url.pathname, publicOrigin).toString();
  const cookieStore = await cookies();
  const stateCookieName = `${OAUTH_STATE_COOKIE_PREFIX}${provider}`;

  // A provider that turns the sign-in down sends an error in place of a code. Starting
  // over here would loop, and would turn a request to add a sign-in into a plain one.
  if (!code && url.searchParams.has('error')) {
    const refused = parseStoredOAuthState(cookieStore.get(stateCookieName)?.value);
    if (!refused || refused.state !== url.searchParams.get('state')) {
      return Errors.badRequest('Invalid OAuth state');
    }
    cookieStore.delete(stateCookieName);
    if (refused.link !== undefined) {
      const { pathname } = new URL(
        openIdentityLink(refused.link)?.mismatchPath ?? PLATFORM_CONNECTIONS_PATH,
        publicOrigin
      );
      return NextResponse.redirect(new URL(pathname, publicOrigin));
    }
    const loginUrl = new URL('/login', publicOrigin);
    const notice: LoginNotice = 'cancelled';
    loginUrl.searchParams.set('notice', notice);
    return NextResponse.redirect(loginUrl);
  }

  if (!code) {
    const state = randomBytes(24).toString('base64url');
    const codeVerifier = randomBytes(32).toString('base64url');
    const codeChallenge = createCodeChallenge(codeVerifier);
    const nonce = randomBytes(24).toString('base64url');
    const requestedRedirect = url.searchParams.get('redirect') || '/dashboard';
    const requestedCampaignToken = url.searchParams.get('campaign_token');
    const campaignToken = isValidCampaignToken(requestedCampaignToken)
      ? requestedCampaignToken
      : undefined;
    const link = url.searchParams.get('link') ?? undefined;
    if (link !== undefined && !(await openLinkAtStart(link))) {
      return NextResponse.redirect(new URL(PLATFORM_CONNECTIONS_PATH, publicOrigin));
    }
    const redirect = await initiateExternalAuth(provider, callbackUrl, state, codeChallenge, {
      nonce,
      // Adding a sign-in to an account needs the person, not only a browser that is still signed in.
      reauthenticate: link !== undefined,
    });

    if (!redirect) {
      const loginUrl = new URL('/login', publicOrigin);
      const providerName = getIdentityAuthority(provider)?.providerName ?? 'That';
      loginUrl.searchParams.set('error', `${providerName} sign-in is unavailable`);
      return NextResponse.redirect(loginUrl);
    }

    cookieStore.set({
      name: stateCookieName,
      value: JSON.stringify({
        state,
        redirect: parseSafeRedirect(requestedRedirect, publicOrigin),
        codeVerifier,
        nonce,
        campaignToken,
        link,
      }),
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 10 * 60,
      path: '/',
    });

    return NextResponse.redirect(redirect.redirectUrl);
  }

  const storedState = parseStoredOAuthState(cookieStore.get(stateCookieName)?.value);
  cookieStore.delete(stateCookieName);
  if (!storedState || storedState.state !== url.searchParams.get('state')) {
    return Errors.badRequest('Invalid OAuth state');
  }

  const authResult = await handleAuthCallback(
    provider,
    code,
    callbackUrl,
    storedState.codeVerifier,
    storedState.nonce
  );

  if (!authResult.success || !authResult.user) {
    await logToAuditTrail(
      await createLogEntry('EXTERNAL_LOGIN_FAILED', {
        provider,
        reason: authResult.error ?? 'Unknown error',
      })
    );
    const loginUrl = new URL('/login', publicOrigin);
    loginUrl.searchParams.set('error', authResult.error ?? 'Authentication failed');
    return NextResponse.redirect(loginUrl);
  }

  const { externalId, email, name } = authResult.user;
  if (!prisma) {
    return Errors.internalServerError('Database is not available');
  }

  // An account that is adding this sign-in keeps its own user. If the link has
  // expired or the browser changed accounts, stop rather than switch users.
  const link = storedState.link === undefined ? null : await openLinkOnReturn(storedState.link);
  if (storedState.link !== undefined && !link) {
    return NextResponse.redirect(new URL(PLATFORM_CONNECTIONS_PATH, publicOrigin));
  }

  let localUser;
  try {
    localUser = link
      ? await linkExternalUser(prisma, link.userId, { provider, externalId })
      : await resolveExternalUser(
          prisma,
          { provider, externalId, email, name },
          { mayCreate: canCreateAccounts(provider) }
        );
  } catch (error) {
    if (link && error instanceof ExternalIdentityMismatchError) {
      return NextResponse.redirect(
        new URL(parseSafeRedirect(link.mismatchPath, publicOrigin), publicOrigin)
      );
    }
    if (
      error instanceof ExternalIdentityEmailConflictError ||
      error instanceof ExternalIdentityUnknownError
    ) {
      const loginUrl = new URL('/login', publicOrigin);
      let notice: LoginNotice = 'email_in_use';
      if (error instanceof ExternalIdentityUnknownError) {
        notice = provider === CELLADORE_PROVIDER_ID ? 'not_linked' : 'signup_moved';
      }
      loginUrl.searchParams.set('notice', notice);
      loginUrl.searchParams.set('error', error.message);
      return NextResponse.redirect(loginUrl);
    }
    throw error;
  }

  const { id: userId, username, role, isNew: isNewUser } = localUser;

  if (authResult.session) {
    try {
      await savePersonSession(userId, authResult.session);
    } catch (error) {
      // Signing in still works; connecting an account will ask for it again.
      console.error('[Auth] Could not keep the Identity sign-in for phoenix-vault', {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
    }
  }

  const token = authService.generateToken({ id: userId, username, role });

  if (isNewUser) {
    const timestamp = new Date().toISOString();
    const method =
      provider === 'google' || provider === 'github' || provider === CELLADORE_PROVIDER_ID
        ? provider
        : 'mystira';
    try {
      await recordAnalyticsEvents(
        [
          {
            eventId: `server:signup_started:${provider}:${userId}`,
            name: 'signup_started',
            properties: { timestamp, method, campaignToken: storedState.campaignToken },
          },
          {
            eventId: `server:signup_completed:${provider}:${userId}`,
            name: 'signup_completed',
            properties: { timestamp, method, campaignToken: storedState.campaignToken },
          },
        ],
        userId,
        prisma
      );
    } catch (error) {
      console.error('[Auth] Failed to record external signup analytics:', error);
    }
  }

  cookieStore.set({
    name: 'auth-token',
    value: token,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 60 * 60,
    path: '/',
  });
  // Signing out has to end the session at the provider this sign-in came from.
  cookieStore.set({
    name: IDENTITY_PROVIDER_COOKIE,
    value: provider,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 60 * 60,
    path: '/',
  });

  await logToAuditTrail(
    await createLogEntry('EXTERNAL_LOGIN_SUCCESS', {
      provider,
      userId,
      username,
      isNewUser,
      linked: Boolean(link),
    })
  );

  return NextResponse.redirect(new URL(storedState.redirect, publicOrigin));
}

export const GET = withRateLimit(
  withErrorHandling(async (req: Request) => {
    const url = new URL(req.url);
    const pathSegments = url.pathname.split('/');
    const providerFromPath = pathSegments[pathSegments.length - 1];
    return handleCallback(req, {
      params: Promise.resolve({ provider: providerFromPath }),
    });
  }),
  '/api/auth/callback',
  RateLimitPresets.OAUTH_CALLBACK,
  'OAUTH_CALLBACK'
);
