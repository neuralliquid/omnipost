/**
 * phoenix-vault settings. The vault holds clients' platform tokens and makes the
 * platform calls itself, so OmniPost never sees a token for an account that is
 * connected through it. Off until its address, audience and at least one
 * provider are configured; until then OmniPost connects accounts itself.
 */

import { mystiraProviderId } from '../auth/identity-authorities';

export const VAULT_PROVIDERS = ['linkedin', 'meta', 'x', 'tiktok'] as const;
export type VaultProvider = (typeof VAULT_PROVIDERS)[number];

export interface VaultConfig {
  baseUrl: string;
  /** Audience of the vault's API registration, for the app's managed identity token. */
  audience: string;
  managedIdentityClientId: string;
}

/** The RFC 8707 resource a person's Identity token must be bound to. */
const DEFAULT_IDENTITY_RESOURCE = 'https://vault.celladoresystems.com/';

function readEnv(name: string): string {
  return (process.env[name] ?? process.env[`CUSTOMCONNSTR_${name}`] ?? '').trim();
}

export function getVaultConfig(): VaultConfig | null {
  const url = readEnv('PHOENIX_VAULT_URL');
  const audience = readEnv('PHOENIX_VAULT_AUDIENCE');
  if (!url || !audience) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && process.env.NODE_ENV === 'production') return null;
    return {
      baseUrl: parsed.origin,
      audience,
      managedIdentityClientId: readEnv('PHOENIX_VAULT_IDENTITY_CLIENT_ID'),
    };
  } catch {
    return null;
  }
}

export function vaultIdentityResource(): string {
  return readEnv('PHOENIX_VAULT_IDENTITY_RESOURCE') || DEFAULT_IDENTITY_RESOURCE;
}

/**
 * The sign-in provider whose tokens the vault accepts. It moves to Celladore Identity
 * with the vault, not with OmniPost's own sign-in, so it has its own setting.
 */
export function vaultIdentityProviderId(): string {
  return readEnv('PHOENIX_VAULT_IDENTITY_PROVIDER') || mystiraProviderId();
}

/** Whether new connections to this provider go through the vault. */
export function isVaultProvider(provider: VaultProvider): boolean {
  if (!getVaultConfig()) return false;
  return readEnv('PHOENIX_VAULT_PROVIDERS')
    .split(',')
    .some(name => name.trim().toLowerCase() === provider);
}

/**
 * Whether the vault may hold accounts, so sign-ins must be bound to it and kept.
 * This doesn't depend on the provider list: emptying that stops new connections,
 * while accounts already in the vault keep posting.
 */
export function isVaultInUse(): boolean {
  return getVaultConfig() !== null;
}
