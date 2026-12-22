/**
 * Where each connectable platform starts its OAuth flow, shared by Platform
 * Connections and onboarding so both send the user straight to the platform's
 * own login. Facebook and Instagram share one Meta connection.
 */
import { apiClient } from '@/lib/api-client';

export type ConnectablePlatform = 'twitter' | 'linkedin' | 'facebook' | 'instagram' | 'tiktok';

export interface ConnectableTarget {
  label: string;
  connectPath: string;
  disconnectPath: string;
  outcomeParam: string;
  /** What disconnecting does, as the confirmation states it. */
  disconnectNote: string;
  /** Other platforms that one authorization connects and disconnects together. */
  sharedWith?: string;
}

export const CONNECTABLE: Record<ConnectablePlatform, ConnectableTarget> = {
  twitter: {
    label: 'X',
    connectPath: '/api/platforms/x/connect',
    disconnectPath: '/api/platforms/x',
    outcomeParam: 'xConnection',
    disconnectNote: 'OmniPost will revoke its access at X and remove its stored connection.',
  },
  linkedin: {
    label: 'LinkedIn',
    connectPath: '/api/platforms/linkedin/connect',
    disconnectPath: '/api/platforms/linkedin',
    outcomeParam: 'linkedinConnection',
    disconnectNote:
      'OmniPost will remove its stored connection. LinkedIn may not let OmniPost revoke its access from here, so to remove that access fully, remove OmniPost in LinkedIn under Settings > Data privacy > Permitted services.',
  },
  facebook: {
    label: 'Facebook',
    connectPath: '/api/platforms/meta/connect',
    disconnectPath: '/api/platforms/meta',
    outcomeParam: 'metaConnection',
    disconnectNote:
      'OmniPost will remove its stored connection. To remove its access at Meta too, remove OmniPost in Facebook under Settings & privacy > Settings > Business integrations.',
    sharedWith: 'Instagram',
  },
  instagram: {
    label: 'Instagram',
    connectPath: '/api/platforms/meta/connect',
    disconnectPath: '/api/platforms/meta',
    outcomeParam: 'metaConnection',
    disconnectNote:
      'OmniPost will remove its stored connection. To remove its access at Meta too, remove OmniPost in Facebook under Settings & privacy > Settings > Business integrations.',
    sharedWith: 'Facebook',
  },
  tiktok: {
    label: 'TikTok',
    connectPath: '/api/platforms/tiktok/connect',
    disconnectPath: '/api/platforms/tiktok',
    outcomeParam: 'tiktokConnection',
    disconnectNote: 'OmniPost will revoke its access at TikTok and remove its stored connection.',
  },
};

/** Outcome messages, keyed by the value a callback puts in its outcome parameter. */
export const OUTCOME_ERRORS: Record<string, (label: string) => string> = {
  denied: label => `${label} authorization was cancelled.`,
  invalid: label => `The ${label} authorization request expired or could not be verified.`,
  failed: label => `${label} could not be connected. Please try again.`,
  error: label => `${label} could not be connected. Please try again.`,
  moved: label => `OmniPost has moved to this address. Choose Connect again to link ${label}.`,
  dialog_failed: () =>
    "Facebook's login stopped with an error before returning to OmniPost. Please try again.",
  token_failed: () =>
    "Facebook accepted the login, but OmniPost couldn't exchange it for access. Please try again.",
  pages_failed: () =>
    "Facebook accepted the login, but OmniPost couldn't read your Pages and permissions. Please try again.",
  save_failed: () =>
    "Facebook accepted the login, but OmniPost couldn't save the connection. Please try again.",
  permissions: () =>
    'Facebook did not give OmniPost permission to post to your Page. Choose Connect again and allow every permission it asks for.',
  no_page: () =>
    'Meta connected, but no Facebook Page was found. Make sure the account manages the Page and that it was selected during sign-in, then connect again.',
};

/**
 * The message for a callback outcome, or null for success and unknown values.
 * Only own keys count, so a query value such as `__proto__` can't reach Object's prototype.
 */
export function outcomeErrorMessage(
  outcome: string,
  label: string,
  providerCode?: string | null
): string | null {
  if (!Object.prototype.hasOwnProperty.call(OUTCOME_ERRORS, outcome)) return null;
  const message = OUTCOME_ERRORS[outcome](label);
  // A provider's numeric code helps support trace the failure; nothing else is shown.
  return providerCode && /^\d{1,6}$/.test(providerCode)
    ? `${message} (${label} error code ${providerCode})`
    : message;
}

/** One entry per outcome parameter, since Facebook and Instagram share one. */
export const OUTCOME_TARGETS: { label: string; outcomeParam: string; codeParam?: string }[] = [
  { label: 'X', outcomeParam: 'xConnection' },
  { label: 'LinkedIn', outcomeParam: 'linkedinConnection' },
  { label: 'Meta', outcomeParam: 'metaConnection', codeParam: 'metaCode' },
  { label: 'TikTok', outcomeParam: 'tiktokConnection' },
];

export function isConnectable(slug: string): slug is ConnectablePlatform {
  return Object.prototype.hasOwnProperty.call(CONNECTABLE, slug);
}

/** Pages a connect flow may return to. Callbacks always land on Platform Connections first. */
export type ConnectReturnPath = '/onboarding';

export const CONNECT_RETURN_KEY = 'omnipost-connect-return';

/** Reads and clears the page a connect flow asked to come back to, if it is an allowed one. */
export function takeConnectReturnPath(): ConnectReturnPath | null {
  try {
    const value = sessionStorage.getItem(CONNECT_RETURN_KEY);
    sessionStorage.removeItem(CONNECT_RETURN_KEY);
    return value === '/onboarding' ? value : null;
  } catch {
    return null;
  }
}

/**
 * Starts the platform's OAuth flow and sends the browser to its login.
 * Throws when the flow could not be started.
 */
export async function startPlatformConnect(
  slug: ConnectablePlatform,
  options: { returnTo?: ConnectReturnPath } = {}
): Promise<void> {
  const target = CONNECTABLE[slug];
  const response = await apiClient.post<{
    authorizationUrl: string | null;
    restartUrl?: string;
  }>(target.connectPath);
  const next = response.authorizationUrl ?? response.restartUrl;
  if (!next) throw new Error(`No ${target.label} authorization URL`);
  try {
    if (options.returnTo) sessionStorage.setItem(CONNECT_RETURN_KEY, options.returnTo);
    else sessionStorage.removeItem(CONNECT_RETURN_KEY);
  } catch {
    // Without storage the callback simply lands on Platform Connections.
  }
  globalThis.location.assign(next);
}
