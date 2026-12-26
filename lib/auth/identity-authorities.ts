/**
 * The identity providers OmniPost trusts for sign-in, read from settings.
 *
 * Mystira Identity is the current one. Celladore Identity is its successor and is
 * off until CELLADORE_IDENTITY_MODE says otherwise:
 *
 *   off     Nothing changes. This is the default.
 *   link    Someone signed in to OmniPost can add their Celladore sign-in and use
 *           it from then on. New accounts still come from Mystira Identity.
 *   signup  New accounts come from Celladore Identity. Mystira Identity still
 *           signs in the people who already have an account.
 *
 * Each provider has its own id, so its own callback address and its own subjects.
 * A subject from one is never treated as a subject from the other.
 */

export const CELLADORE_PROVIDER_ID = 'celladore';

export type CelladoreIdentityMode = 'off' | 'link' | 'signup';

export interface IdentityAuthority {
  providerId: string;
  providerName: string;
  issuerUrl: string;
  clientId: string;
  clientSecret: string;
  scope: string;
  /** Stand-in email domain for people whose provider shares no usable address. */
  placeholderEmailDomain: string;
  /** Check the issuer, its published keys and the ID token before trusting a sign-in. */
  strict: boolean;
}

/**
 * Hosts of the Mystira-run service. `id.celladoresystems.com` is an extra address
 * of that same service, so it is not the Celladore issuer in spite of its name.
 */
const MYSTIRA_SERVICE_HOSTS = new Set(['identity.mystira.app', 'id.celladoresystems.com']);

let lastConfigurationWarning: string | null = null;

function readEnv(name: string): string {
  return (process.env[name] ?? '').trim();
}

/** The provider id Mystira Identity sign-ins are stored under. */
export function mystiraProviderId(): string {
  return readEnv('MYSTIRA_IDENTITY_PROVIDER_ID') || 'mystira';
}

function mystiraAuthority(): IdentityAuthority | null {
  const issuerUrl = process.env.MYSTIRA_IDENTITY_ISSUER_URL;
  const clientId = process.env.MYSTIRA_IDENTITY_CLIENT_ID;
  const clientSecret = process.env.MYSTIRA_IDENTITY_CLIENT_SECRET;
  if (process.env.MYSTIRA_IDENTITY_ENABLED !== 'true' || !issuerUrl || !clientId || !clientSecret) {
    return null;
  }
  return {
    providerId: mystiraProviderId(),
    providerName: process.env.MYSTIRA_IDENTITY_PROVIDER_NAME || 'Mystira Identity',
    issuerUrl: issuerUrl.replace(/\/+$/, ''),
    clientId,
    clientSecret,
    scope: process.env.MYSTIRA_IDENTITY_SCOPE || 'openid profile email',
    placeholderEmailDomain: 'identity.mystira.app',
    strict: false,
  };
}

/** Why the Celladore settings can't be used, or null when they can. */
function celladoreProblem(settings: {
  mode: string;
  issuerUrl: string;
  clientId: string;
  clientSecret: string;
}): string | null {
  if (settings.mode !== 'link' && settings.mode !== 'signup') {
    return 'CELLADORE_IDENTITY_MODE must be off, link or signup';
  }
  if (!settings.issuerUrl || !settings.clientId || !settings.clientSecret) {
    return 'the issuer, client ID or client secret is missing';
  }
  let issuer: URL;
  try {
    issuer = new URL(settings.issuerUrl);
  } catch {
    return 'the issuer is not a valid address';
  }
  if (issuer.protocol !== 'https:') return 'the issuer must use https';
  if (MYSTIRA_SERVICE_HOSTS.has(issuer.hostname)) {
    return 'the issuer is an address of Mystira Identity, not of Celladore Identity';
  }
  if (settings.clientSecret === process.env.MYSTIRA_IDENTITY_CLIENT_SECRET) {
    return 'the client secret is the one registered with Mystira Identity';
  }
  if (mystiraProviderId() === CELLADORE_PROVIDER_ID) {
    return 'Mystira Identity uses the same provider id';
  }
  return null;
}

function celladoreAuthority(): (IdentityAuthority & { mode: 'link' | 'signup' }) | null {
  const settings = {
    mode: readEnv('CELLADORE_IDENTITY_MODE').toLowerCase() || 'off',
    issuerUrl: readEnv('CELLADORE_IDENTITY_ISSUER_URL'),
    clientId: readEnv('CELLADORE_IDENTITY_CLIENT_ID'),
    clientSecret: readEnv('CELLADORE_IDENTITY_CLIENT_SECRET'),
  };
  if (settings.mode === 'off') return null;

  const problem = celladoreProblem(settings);
  if (problem) {
    if (problem !== lastConfigurationWarning) {
      console.error(`[IdentityProvider] Celladore Identity stays off: ${problem}`);
      lastConfigurationWarning = problem;
    }
    return null;
  }
  return {
    providerId: CELLADORE_PROVIDER_ID,
    providerName: readEnv('CELLADORE_IDENTITY_PROVIDER_NAME') || 'Celladore Identity',
    issuerUrl: settings.issuerUrl.replace(/\/+$/, ''),
    clientId: settings.clientId,
    clientSecret: settings.clientSecret,
    scope: readEnv('CELLADORE_IDENTITY_SCOPE') || 'openid profile email',
    placeholderEmailDomain: 'identity.celladoresystems.com',
    strict: true,
    mode: settings.mode as 'link' | 'signup',
  };
}

/** Every provider people can sign in with, the one for new accounts first. */
export function getIdentityAuthorities(): IdentityAuthority[] {
  const mystira = mystiraAuthority();
  const celladore = celladoreAuthority();
  const ordered = celladore?.mode === 'signup' ? [celladore, mystira] : [mystira, celladore];
  return ordered.filter((authority): authority is IdentityAuthority => authority !== null);
}

export function getIdentityAuthority(providerId: string): IdentityAuthority | null {
  return getIdentityAuthorities().find(authority => authority.providerId === providerId) ?? null;
}

/**
 * Whether a first sign-in with this provider may create an OmniPost account.
 * Broken Celladore settings leave Mystira Identity in charge, as before.
 */
export function canCreateAccounts(providerId: string): boolean {
  const celladore = celladoreAuthority();
  if (providerId === CELLADORE_PROVIDER_ID) return celladore?.mode === 'signup';
  return celladore?.mode !== 'signup' || providerId !== mystiraProviderId();
}

/** Whether people can still open an account with a username and password. */
export function allowsPasswordSignup(): boolean {
  return celladoreAuthority()?.mode !== 'signup';
}
