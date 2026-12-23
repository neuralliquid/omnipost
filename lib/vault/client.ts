/** Calls phoenix-vault's API as OmniPost, on behalf of one person. */
import { z } from 'zod';
import { getManagedIdentityToken } from '@/lib/media/identity';
import { getVaultConfig, type VaultProvider } from './config';
import { getPersonToken } from './person-session';

/** Longer than the vault's own 20-second limit on a platform call, so its answer arrives. */
const REQUEST_TIMEOUT_MS = 30_000;

const connectionSchema = z.object({
  id: z.string().uuid(),
  provider: z.enum(['linkedin', 'meta', 'x', 'tiktok']),
  displayName: z.string(),
  status: z.string(),
  scopes: z.array(z.string()),
  targets: z.array(
    z.object({
      id: z.string().uuid(),
      kind: z.enum(['facebook_page', 'instagram_account']),
      displayName: z.string(),
      /** The linked Page's target id, on Instagram accounts. */
      pageId: z.string().uuid().optional(),
    })
  ),
});
export type VaultConnection = z.infer<typeof connectionSchema>;
export type VaultTarget = VaultConnection['targets'][number];

const startSchema = z.object({ authorizeUrl: z.string().url() });
const callSchema = z.object({
  status: z.number().int(),
  body: z.unknown(),
  headers: z.record(z.string(), z.string()).default({}),
});
export type VaultCallResult = z.infer<typeof callSchema>;

export interface VaultCall {
  operation: string;
  targetId?: string;
  params?: Record<string, string>;
  query?: Record<string, string>;
  body?: Record<string, unknown>;
}

/** The vault answered with an error of its own; `code` is its short machine code. */
export class VaultRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string
  ) {
    super(`phoenix-vault answered ${status} (${code})`);
    this.name = 'VaultRequestError';
  }
}

/** The vault could not be reached, or did not answer in time. */
export class VaultUnreachableError extends Error {
  constructor(
    /** True when the request may have reached the vault before the failure. */
    readonly mayHaveArrived: boolean
  ) {
    super('phoenix-vault could not be reached');
    this.name = 'VaultUnreachableError';
  }
}

/** Connection failures that happen before any request is sent. */
const NOT_SENT_CODES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'UND_ERR_CONNECT_TIMEOUT',
]);

function notSent(error: unknown): boolean {
  const cause = (error as { cause?: { code?: unknown } } | null)?.cause;
  return typeof cause?.code === 'string' && NOT_SENT_CODES.has(cause.code);
}

async function vaultRequest<T>(
  userId: string,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  schema: z.ZodType<T>,
  body?: unknown
): Promise<T> {
  const config = getVaultConfig();
  if (!config) throw new Error('phoenix-vault is not configured');
  const [serviceToken, personToken] = await Promise.all([
    getManagedIdentityToken(config.managedIdentityClientId, config.audience),
    getPersonToken(userId),
  ]);

  let response: Response;
  let payload: unknown;
  try {
    response = await fetch(`${config.baseUrl}${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${serviceToken}`,
        'X-Vault-Person-Token': personToken,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    payload = await response.json().catch(() => null);
  } catch (error) {
    throw new VaultUnreachableError(!notSent(error));
  }
  if (response.status < 200 || response.status >= 300) {
    const code = (payload as { error?: unknown } | null)?.error;
    throw new VaultRequestError(
      response.status,
      typeof code === 'string' && /^[a-z_]{1,40}$/.test(code) ? code : 'unknown_error'
    );
  }
  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new VaultRequestError(500, 'unexpected_answer');
  return parsed.data;
}

export function startVaultConnection(
  userId: string,
  provider: VaultProvider,
  bindingHash: string
): Promise<{ authorizeUrl: string }> {
  return vaultRequest(userId, 'POST', '/v1/connect-requests', startSchema, {
    provider,
    bindingHash,
  });
}

export function completeVaultConnection(
  userId: string,
  input: { state: string; code: string; binding: string }
): Promise<VaultConnection> {
  return vaultRequest(userId, 'POST', '/v1/connect-requests/complete', connectionSchema, input);
}

export function callVaultConnection(
  userId: string,
  connectionId: string,
  call: VaultCall
): Promise<VaultCallResult> {
  const path = `/v1/connections/${encodeURIComponent(connectionId)}/calls`;
  return vaultRequest(userId, 'POST', path, callSchema, call);
}

/** Ends a connection at the vault. One that is already gone counts as ended. */
/** The person's live connections, whichever ones OmniPost still knows about. */
export async function listVaultConnections(userId: string): Promise<VaultConnection[]> {
  const schema = z.object({ connections: z.array(connectionSchema) });
  return (await vaultRequest(userId, 'GET', '/v1/connections', schema)).connections;
}

export async function deleteVaultConnection(userId: string, connectionId: string): Promise<void> {
  try {
    const path = `/v1/connections/${encodeURIComponent(connectionId)}`;
    await vaultRequest(userId, 'DELETE', path, z.unknown());
  } catch (error) {
    if (error instanceof VaultRequestError && error.status === 404) return;
    throw error;
  }
}
