/**
 * Where to send the user after signing in. The dashboard gate sends unauthenticated visitors to
 * `/login?next=<where they were going>`, so the destination survives the sign-in.
 *
 * Only same-origin paths are accepted. `//host` and `/\host` are protocol-relative and would turn
 * the login page into an open redirect, so anything that is not a plain absolute path falls back.
 */
export const DEFAULT_POST_LOGIN_PATH = '/dashboard';

// URL parsers strip tabs and newlines and read a backslash as a slash, so `/\t/evil.example` becomes
// `//evil.example`. No legitimate in-app path contains any of these, so refuse them outright.
const UNSAFE_CHARACTERS = /[\u0000-\u001f\u007f\\]/;
const PARSE_BASE = 'http://omnipost.invalid';

export function safeNextPath(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || UNSAFE_CHARACTERS.test(raw)) {
    return DEFAULT_POST_LOGIN_PATH;
  }
  // Belt and braces: whatever the string looks like, it must parse as a path on our own origin.
  let pathname: string;
  try {
    const parsed = new URL(raw, PARSE_BASE);
    if (parsed.origin !== PARSE_BASE) return DEFAULT_POST_LOGIN_PATH;
    pathname = parsed.pathname;
  } catch {
    return DEFAULT_POST_LOGIN_PATH;
  }
  // The login and signup pages would bounce an authenticated user straight back to themselves.
  // Judge the resolved path, not the raw string: `/login#x` and `/a/../login` both land on /login.
  if (/^\/(login|signup)(\/|$)/.test(pathname)) {
    return DEFAULT_POST_LOGIN_PATH;
  }
  return raw;
}

export function loginUrlFor(path: string, search = ''): string {
  const target = `${path}${search}`;
  return target === '/' || target === '' ? '/login' : `/login?next=${encodeURIComponent(target)}`;
}

export function nextPathFromLocation(search: string): string {
  return safeNextPath(new URLSearchParams(search).get('next'));
}
