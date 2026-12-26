/**
 * Why a provider sign-in ended back on the login page. The address carries only the
 * key, so a link can't put words of its own on the page.
 */
export const LOGIN_NOTICES = {
  not_linked:
    "That Celladore Identity sign-in isn't linked to an OmniPost account yet. Sign in the way you normally do, then link it in Settings.",
  signup_moved: 'New OmniPost accounts are created with Celladore Identity.',
  cancelled: 'That sign-in was cancelled or refused. Nothing was changed.',
  email_in_use:
    'An OmniPost account already uses that email. Sign in the way you normally do, then link this sign-in in Settings.',
} as const;

export type LoginNotice = keyof typeof LOGIN_NOTICES;

export function loginNoticeFrom(search: string): string | null {
  const key = new URLSearchParams(search).get('notice');
  return key !== null && Object.hasOwn(LOGIN_NOTICES, key)
    ? LOGIN_NOTICES[key as LoginNotice]
    : null;
}
