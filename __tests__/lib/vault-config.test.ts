import { afterEach, beforeEach, describe, expect, test } from '@jest/globals';
import { chooseVaultPage } from '../../lib/vault/accounts';
import {
  getVaultConfig,
  isVaultInUse,
  isVaultProvider,
  vaultIdentityResource,
} from '../../lib/vault/config';

const originalEnvironment = { ...process.env };

describe('phoenix-vault settings', () => {
  beforeEach(() => {
    process.env.PHOENIX_VAULT_URL = 'https://vault.example/';
    process.env.PHOENIX_VAULT_AUDIENCE = 'api://phoenix-vault';
    process.env.PHOENIX_VAULT_PROVIDERS = 'x, LinkedIn';
  });

  afterEach(() => {
    process.env = { ...originalEnvironment };
  });

  test('providers move to the vault one at a time', () => {
    expect(getVaultConfig()?.baseUrl).toBe('https://vault.example');
    expect(isVaultProvider('x')).toBe(true);
    expect(isVaultProvider('linkedin')).toBe(true);
    expect(isVaultProvider('meta')).toBe(false);
  });

  test('an empty provider list stops new connections but keeps sign-ins for held accounts', () => {
    process.env.PHOENIX_VAULT_PROVIDERS = '';
    expect(isVaultProvider('x')).toBe(false);
    expect(isVaultInUse()).toBe(true);
  });

  test('nothing uses the vault until its address and audience are set', () => {
    delete process.env.PHOENIX_VAULT_AUDIENCE;
    expect(getVaultConfig()).toBeNull();
    expect(isVaultInUse()).toBe(false);
  });

  // Identity compares this byte for byte with a normalized URL, which ends in a slash.
  test('asks Identity for the vault by its normalized address', () => {
    delete process.env.PHOENIX_VAULT_IDENTITY_RESOURCE;
    delete process.env.CUSTOMCONNSTR_PHOENIX_VAULT_IDENTITY_RESOURCE;
    const resource = vaultIdentityResource();
    expect(resource).toBe('https://vault.celladoresystems.com/');
    expect(resource).toBe(new URL(resource).href);
  });
});

describe('choosing a Page from the vault', () => {
  const page = (id: string) => ({ id, kind: 'facebook_page' as const, displayName: `Page ${id}` });
  const instagram = (id: string, pageId: string) => ({
    id,
    kind: 'instagram_account' as const,
    displayName: `@${id}`,
    pageId,
  });

  test('pairs an Instagram account with its own Page', () => {
    const pick = chooseVaultPage([page('a'), page('b'), instagram('ig', 'b')]);
    expect(pick?.page.id).toBe('b');
    expect(pick?.instagram?.id).toBe('ig');
  });

  test('falls back to the first Page, and to nothing without one', () => {
    expect(chooseVaultPage([page('a'), page('b')])).toEqual({ page: page('a'), instagram: null });
    expect(chooseVaultPage([])).toBeNull();
  });
});
