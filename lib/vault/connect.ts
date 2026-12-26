/** Connect, callback and disconnect for platforms whose tokens phoenix-vault holds. */
import { createHash, randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getIdentityAuthority } from '@/lib/auth/identity-authorities';
import { sealIdentityLink } from '@/lib/auth/identity-link';
import { connectRestartUrl } from '@/lib/platforms/connect-host';
import { callbackParams } from '@/lib/platforms/connect-outcomes';
import { createOAuthCallback } from '@/lib/platforms/oauth-callback';
import { decryptSecret, encryptSecret } from '@/lib/platforms/x/crypto';
import {
  disconnectVaultAccounts,
  getVaultConnectionBaseline,
  isVaultConnectionKept,
  saveVaultAccounts,
} from './accounts';
import {
  completeVaultConnection,
  deleteVaultConnection,
  startVaultConnection,
  VaultRequestError,
  VaultUnreachableError,
} from './client';
import { isVaultProvider, vaultIdentityProviderId, type VaultProvider } from './config';
import { hasPersonSession, PersonSignInRequiredError } from './person-session';

const FLOW_MAX_AGE_SECONDS = 10 * 60;
const FLOW_PURPOSE = 'vault-connect-flow';

interface ProviderDetails {
  label: string;
  /** Prefix of the outcome parameters the settings page reads. */
  key: string;
  deniedErrors: readonly string[];
  dialogCodeParam?: string;
  connectedOutcome?: string;
}

const PROVIDERS: Record<VaultProvider, ProviderDetails> = {
  x: { label: 'X', key: 'x', deniedErrors: ['access_denied'], connectedOutcome: 'success' },
  linkedin: {
    label: 'LinkedIn',
    key: 'linkedin',
    deniedErrors: ['user_cancelled_login', 'user_cancelled_authorize'],
    connectedOutcome: 'success',
  },
  meta: { label: 'Meta', key: 'meta', deniedErrors: [], dialogCodeParam: 'error_code' },
  tiktok: { label: 'TikTok', key: 'tiktok', deniedErrors: ['access_denied'] },
};

const flowSchema = z.object({
  state: z.string().min(32).max(500),
  binding: z.string().min(32).max(200),
  userId: z.string().min(1),
  /** The stored accounts' revision when Connect started. */
  baseline: z.string().max(500),
  expiresAt: z.number().int().positive(),
});
type VaultFlow = z.infer<typeof flowSchema>;

function openFlow(sealed: string): VaultFlow | null {
  try {
    const flow = flowSchema.parse(JSON.parse(decryptSecret(sealed, FLOW_PURPOSE)));
    return flow.expiresAt > Date.now() ? flow : null;
  } catch {
    return null;
  }
}

function cookieName(provider: VaultProvider): string {
  return `omnipost-vault-${provider}-flow`;
}

function callbackPath(provider: VaultProvider): string {
  return `/api/platforms/${provider}/callback`;
}

/** The callback registered with the platform, which the vault sends people back to. */
function redirectUri(provider: VaultProvider): string {
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!siteUrl) throw new Error('NEXT_PUBLIC_SITE_URL is not configured');
  return new URL(callbackPath(provider), siteUrl).toString();
}

/**
 * Signs the person in to the Identity the vault trusts, then returns to Platform Connections to
 * choose Connect. The link keeps them in the OmniPost account they are using, also
 * when they signed in to it with a password.
 */
function signInUrl(provider: VaultProvider, userId: string): string {
  const { outcomeParam } = callbackParams(PROVIDERS[provider].key);
  const url = new URL(`/api/auth/callback/${vaultIdentityProviderId()}`, redirectUri(provider));
  const returnTo = (outcome: string) => `/settings/platforms?${outcomeParam}=${outcome}`;
  url.searchParams.set('redirect', returnTo('signed_in'));
  url.searchParams.set(
    'link',
    sealIdentityLink(userId, {
      mismatchPath: returnTo('identity_mismatch'),
      // The page reads this outcome to finish what started the connection, such as onboarding.
      cancelledPath: returnTo('denied'),
    })
  );
  return url.toString();
}

export type VaultConnectStart =
  | { restartUrl: string }
  | { authorizationUrl: string; setCookie: (response: NextResponse) => void };

/** Starts a connection at the vault, or returns null when OmniPost runs this login itself. */
export async function startVaultConnect(
  request: Request,
  provider: VaultProvider,
  userId: string
): Promise<VaultConnectStart | null> {
  if (!isVaultProvider(provider)) return null;
  const { outcomeParam } = callbackParams(PROVIDERS[provider].key);
  const restartUrl = connectRestartUrl(request, redirectUri(provider), outcomeParam);
  if (restartUrl) return { restartUrl };
  if (!(await hasPersonSession(userId))) return { restartUrl: signInUrl(provider, userId) };

  const baseline = await getVaultConnectionBaseline(userId, provider);
  const binding = randomBytes(32).toString('base64url');
  const bindingHash = createHash('sha256').update(binding).digest('base64url');
  let authorizeUrl: string;
  try {
    ({ authorizeUrl } = await startVaultConnection(userId, provider, bindingHash));
  } catch (error) {
    const signedOut =
      error instanceof PersonSignInRequiredError ||
      (error instanceof VaultRequestError && error.code === 'person_not_verified');
    if (signedOut) return { restartUrl: signInUrl(provider, userId) };
    throw error;
  }
  const state = new URL(authorizeUrl).searchParams.get('state');
  const sealed = encryptSecret(
    JSON.stringify(
      flowSchema.parse({
        state,
        binding,
        userId,
        baseline,
        expiresAt: Date.now() + FLOW_MAX_AGE_SECONDS * 1000,
      })
    ),
    FLOW_PURPOSE
  );
  return {
    authorizationUrl: authorizeUrl,
    setCookie: response => {
      response.cookies.set(cookieName(provider), sealed, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: FLOW_MAX_AGE_SECONDS,
        path: callbackPath(provider),
      });
    },
  };
}

/** The JSON answer the settings page and onboarding expect from a connect route. */
export async function vaultConnectResponse(
  request: Request,
  provider: VaultProvider,
  userId: string
): Promise<NextResponse | null> {
  const start = await startVaultConnect(request, provider, userId);
  if (!start) return null;
  if ('restartUrl' in start) {
    return NextResponse.json({ authorizationUrl: null, restartUrl: start.restartUrl });
  }
  const response = NextResponse.json({ authorizationUrl: start.authorizationUrl });
  start.setCookie(response);
  return response;
}

function vaultCallback(provider: VaultProvider) {
  const details = PROVIDERS[provider];
  return createOAuthCallback<VaultFlow>({
    ...details,
    redirectUri: () => redirectUri(provider),
    cookieName: cookieName(provider),
    cookiePath: callbackPath(provider),
    openFlow,
    // The vault's short codes, such as account_in_use, are safe to show.
    isProviderError: error => error instanceof VaultRequestError,
    connect: async (flow, code, { step, onFailure }) => {
      let connection;
      try {
        connection = await completeVaultConnection(flow.userId, {
          state: flow.state,
          code,
          binding: flow.binding,
        });
      } catch (error) {
        if (error instanceof VaultRequestError && error.code === 'missing_scopes') {
          return 'permissions';
        }
        throw error;
      }
      step('save');
      // The vault gives a reconnected account its earlier id, so end the connection
      // only when no stored account uses it.
      onFailure(async () => {
        if (await isVaultConnectionKept(flow.userId, connection.id)) return;
        await deleteVaultConnection(flow.userId, connection.id);
      });
      const outcome = await saveVaultAccounts(flow.userId, connection, flow.baseline);
      if (outcome === 'no_page') {
        // Nothing can be posted with it, so the vault shouldn't keep the token.
        await deleteVaultConnection(flow.userId, connection.id);
        return 'no_page';
      }
    },
  });
}

/** Uses the vault's callback while the vault handles this provider, else OmniPost's own. */
export function withVaultCallback(
  provider: VaultProvider,
  direct: (request: Request) => Promise<NextResponse>
): (request: Request) => Promise<NextResponse> {
  const viaVault = vaultCallback(provider);
  return request => (isVaultProvider(provider) ? viaVault(request) : direct(request));
}

/** Disconnects at the vault, or returns null when OmniPost holds the token itself. */
export async function vaultDisconnectResponse(
  provider: VaultProvider,
  userId: string
): Promise<NextResponse | null> {
  try {
    const disconnected = await disconnectVaultAccounts(userId, provider);
    return disconnected === null ? null : NextResponse.json({ disconnected });
  } catch (error) {
    const { label } = PROVIDERS[provider];
    if (error instanceof PersonSignInRequiredError) {
      // Only a sign-in with the Identity the vault trusts helps here.
      const identity = getIdentityAuthority(vaultIdentityProviderId())?.providerName;
      return NextResponse.json(
        {
          error: 'sign_in_required',
          code: 'SIGN_IN_REQUIRED',
          message: `Sign in to OmniPost again${identity ? ` with ${identity}` : ''}, then disconnect ${label}.`,
        },
        { status: 409 }
      );
    }
    if (error instanceof VaultRequestError || error instanceof VaultUnreachableError) {
      return NextResponse.json(
        {
          error: 'disconnect_failed',
          message: `${label} could not be disconnected just now. Please try again.`,
        },
        { status: 502 }
      );
    }
    throw error;
  }
}
