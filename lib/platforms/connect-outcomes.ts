/**
 * What a platform's OAuth callback reports back, shared by the callbacks that
 * write it and the pages that show it. Every platform names the step that
 * failed in the same way, so a failed connect says what went wrong.
 * Kept free of browser and server code so both sides can import it.
 */

/** The steps every callback runs after the platform's login, in order. */
export type CallbackStep = 'token' | 'profile' | 'pages' | 'save';

/** The outcome a callback reports when that step throws. */
export const STEP_OUTCOMES: Record<CallbackStep, string> = {
  token: 'token_failed',
  profile: 'profile_failed',
  pages: 'pages_failed',
  save: 'save_failed',
};

/** Outcome messages, keyed by the value a callback puts in its outcome parameter. */
export const OUTCOME_ERRORS: Record<string, (label: string) => string> = {
  denied: label => `${label} authorization was cancelled.`,
  invalid: label => `The ${label} authorization request expired or could not be verified.`,
  failed: label => `${label} could not be connected. Please try again.`,
  error: label => `${label} could not be connected. Please try again.`,
  moved: label => `OmniPost has moved to this address. Choose Connect again to link ${label}.`,
  signed_in: label => `You're signed in again. Choose Connect to link ${label}.`,
  identity_mismatch: label =>
    `That Mystira sign-in isn't the one for this OmniPost account. Sign out of Mystira Identity, then choose Connect again to link ${label}.`,
  dialog_failed: label =>
    `${label}'s login stopped with an error before returning to OmniPost. Please try again.`,
  token_failed: label =>
    `${label} accepted the login, but OmniPost couldn't exchange it for access. Please try again.`,
  profile_failed: label =>
    `${label} accepted the login, but OmniPost couldn't read your account details. Please try again.`,
  pages_failed: label =>
    `${label} accepted the login, but OmniPost couldn't read your Pages and permissions. Please try again.`,
  save_failed: label =>
    `${label} accepted the login, but OmniPost couldn't save the connection. Please try again.`,
  permissions: () =>
    'Facebook did not give OmniPost permission to post to your Page. Choose Connect again and allow every permission it asks for.',
  page_permission: () =>
    'LinkedIn did not give OmniPost permission to post to your Page. Choose Connect again and allow every permission it asks for.',
  no_linkedin_page: () =>
    'LinkedIn found no Page you can post as. Ask an admin of the Page to make you a super admin or content admin, then connect again.',
  page_in_use: () =>
    'That LinkedIn Page is already connected to another OmniPost account. Disconnect it there first, or choose another Page.',
  no_page: () =>
    'Meta connected, but no Facebook Page was found. Make sure the account manages the Page and that it was selected during sign-in, then connect again.',
};

/**
 * A platform's own error code, when it is short and plain, such as Meta's 100
 * or TikTok's invalid_grant. Anything else is dropped, since a platform's
 * message can echo what was sent to it.
 */
export function safeProviderCode(value: unknown): string | null {
  const code = typeof value === 'number' ? String(value) : typeof value === 'string' ? value : '';
  return /^[A-Za-z0-9_.-]{1,40}$/.test(code) ? code : null;
}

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
  const code = safeProviderCode(providerCode);
  // A platform's code helps support trace the failure; nothing else is shown.
  return code ? `${message} (${label} error code ${code})` : message;
}

/** The query parameters a callback writes: `<key>Connection` and `<key>Code`. */
export function callbackParams(key: string) {
  return { outcomeParam: `${key}Connection`, codeParam: `${key}Code` };
}

/** One entry per callback, since Facebook and Instagram share one. */
export const OUTCOME_TARGETS: { label: string; outcomeParam: string; codeParam: string }[] = [
  { label: 'X', ...callbackParams('x') },
  { label: 'LinkedIn', ...callbackParams('linkedin') },
  { label: 'LinkedIn Page', ...callbackParams('linkedinPage') },
  { label: 'Meta', ...callbackParams('meta') },
  { label: 'TikTok', ...callbackParams('tiktok') },
];
