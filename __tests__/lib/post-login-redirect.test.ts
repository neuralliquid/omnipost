import { describe, expect, test } from '@jest/globals';
import {
  loginUrlFor,
  nextPathFromLocation,
  safeNextPath,
} from '../../lib/auth/post-login-redirect';

describe('safeNextPath', () => {
  test('keeps same-origin paths with their query', () => {
    expect(safeNextPath('/content/new?x=1')).toBe('/content/new?x=1');
  });

  test.each([null, undefined, '', 'content', 'https://evil.example', '//evil.example', '/\\evil'])(
    'falls back for %p',
    raw => {
      expect(safeNextPath(raw)).toBe('/dashboard');
    }
  );

  // URL parsers strip tabs and newlines, so these would otherwise resolve to //evil.example.
  test.each(['/\t/evil.example', '/\n/evil.example', '/\r/evil.example', '/\u0000/evil.example'])(
    'refuses control characters that parse into a protocol-relative URL (%j)',
    raw => {
      expect(safeNextPath(raw)).toBe('/dashboard');
      expect(nextPathFromLocation(`?next=${encodeURIComponent(raw)}`)).toBe('/dashboard');
    }
  );

  test.each(['/login#section', '/a/../login', '/a/../signup?x=1', '/login/'])(
    'judges the resolved path, so %s does not loop to sign-in',
    raw => {
      expect(safeNextPath(raw)).toBe('/dashboard');
    }
  );

  test('keeps a path that merely contains login', () => {
    expect(safeNextPath('/settings/login-history')).toBe('/settings/login-history');
  });

  test('does not loop back to the login or signup pages', () => {
    expect(safeNextPath('/login')).toBe('/dashboard');
    expect(safeNextPath('/signup?next=/x')).toBe('/dashboard');
  });
});

describe('loginUrlFor', () => {
  test('encodes the destination', () => {
    expect(loginUrlFor('/content', '?tab=a&b=1')).toBe('/login?next=%2Fcontent%3Ftab%3Da%26b%3D1');
  });

  test('has no next for the root', () => {
    expect(loginUrlFor('/', '')).toBe('/login');
  });
});

describe('nextPathFromLocation', () => {
  test('reads next from a query string', () => {
    expect(nextPathFromLocation('?next=%2Fsettings')).toBe('/settings');
    expect(nextPathFromLocation('')).toBe('/dashboard');
  });
});
