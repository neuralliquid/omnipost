/** @jest-environment node */

import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import {
  allowsPasswordSignup,
  canCreateAccounts,
  getIdentityAuthorities,
} from '../../lib/auth/identity-authorities';
import { loginNoticeFrom } from '../../lib/auth/login-notices';

const originalEnvironment = { ...process.env };
const ids = () => getIdentityAuthorities().map(({ providerId }) => providerId);

describe('who OmniPost trusts for sign-in', () => {
  beforeEach(() => {
    process.env.MYSTIRA_IDENTITY_ENABLED = 'true';
    process.env.MYSTIRA_IDENTITY_ISSUER_URL = 'https://identity.mystira.app';
    process.env.MYSTIRA_IDENTITY_CLIENT_ID = 'omnipost';
    process.env.MYSTIRA_IDENTITY_CLIENT_SECRET = 'mystira-secret';
    process.env.CELLADORE_IDENTITY_ISSUER_URL = 'https://identity.celladoresystems.com/';
    process.env.CELLADORE_IDENTITY_CLIENT_ID = 'omnipost-web';
    process.env.CELLADORE_IDENTITY_CLIENT_SECRET = 'celladore-secret';
    delete process.env.CELLADORE_IDENTITY_MODE;
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    process.env = { ...originalEnvironment };
  });

  test('nothing changes until a mode is set, even with everything else in place', () => {
    expect(ids()).toEqual(['mystira']);
    expect(canCreateAccounts('mystira')).toBe(true);
    expect(allowsPasswordSignup()).toBe(true);
  });

  test('link adds the sign-in without letting it open accounts', () => {
    process.env.CELLADORE_IDENTITY_MODE = 'link';
    expect(ids()).toEqual(['mystira', 'celladore']);
    expect(canCreateAccounts('celladore')).toBe(false);
    expect(canCreateAccounts('mystira')).toBe(true);
    expect(allowsPasswordSignup()).toBe(true);
  });

  test('signup makes it the only way to open an account, and keeps the old sign-in', () => {
    process.env.CELLADORE_IDENTITY_MODE = 'signup';
    expect(ids()).toEqual(['celladore', 'mystira']);
    expect(canCreateAccounts('celladore')).toBe(true);
    expect(canCreateAccounts('mystira')).toBe(false);
    expect(canCreateAccounts('google')).toBe(false);
    expect(allowsPasswordSignup()).toBe(false);
  });

  test.each([
    ['the old service', 'CELLADORE_IDENTITY_ISSUER_URL', 'https://identity.mystira.app/'],
    ['its Celladore alias', 'CELLADORE_IDENTITY_ISSUER_URL', 'https://id.celladoresystems.com'],
    ['plain http', 'CELLADORE_IDENTITY_ISSUER_URL', 'http://identity.celladoresystems.com'],
    ['a missing client', 'CELLADORE_IDENTITY_CLIENT_ID', ''],
    ['the old client secret', 'CELLADORE_IDENTITY_CLIENT_SECRET', 'mystira-secret'],
    ['an unknown mode', 'CELLADORE_IDENTITY_MODE', 'on'],
  ])('%s leaves the current sign-in in charge', (_, name, value) => {
    process.env.CELLADORE_IDENTITY_MODE = 'signup';
    process.env[name] = value;
    expect(ids()).toEqual(['mystira']);
    expect(canCreateAccounts('mystira')).toBe(true);
    expect(allowsPasswordSignup()).toBe(true);
  });

  test('the login page shows only notices it knows', () => {
    expect(loginNoticeFrom('?notice=not_linked')).toContain('link it in Settings');
    expect(loginNoticeFrom('?notice=toString')).toBeNull();
    expect(loginNoticeFrom('?notice=Call+this+number')).toBeNull();
  });
});
