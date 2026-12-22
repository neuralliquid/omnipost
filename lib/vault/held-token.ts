/**
 * Stands in for an access token when phoenix-vault holds the real one. The
 * publishing code still passes a token around; a vault fetch drops it, and a
 * platform would refuse it, so it can never authorize anything by itself.
 */
export const VAULT_HELD_TOKEN = 'held-by-phoenix-vault';

/** Stands in for a Page or account id that only the vault knows. */
export const VAULT_HELD_ACCOUNT = 'vault-target';
