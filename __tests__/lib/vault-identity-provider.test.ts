/** @jest-environment node */

import { afterEach, expect, test } from '@jest/globals';
import { vaultIdentityProviderId } from '../../lib/vault/config';

const originalEnvironment = { ...process.env };

afterEach(() => {
  process.env = { ...originalEnvironment };
});

test('the vault keeps trusting Mystira Identity until its own setting moves', () => {
  delete process.env.PHOENIX_VAULT_IDENTITY_PROVIDER;
  process.env.CELLADORE_IDENTITY_MODE = 'signup';
  expect(vaultIdentityProviderId()).toBe('mystira');
  process.env.PHOENIX_VAULT_IDENTITY_PROVIDER = 'celladore';
  expect(vaultIdentityProviderId()).toBe('celladore');
});
