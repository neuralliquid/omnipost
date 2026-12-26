/** Checks an OpenID Connect ID token against the issuer's published signing keys. */
import { createPublicKey, type JsonWebKey } from 'crypto';
import jwt from 'jsonwebtoken';

export type SigningKey = JsonWebKey & { kid?: string; use?: string; alg?: string };

/** The token names a key the issuer hasn't published, or not yet. */
export class UnknownSigningKeyError extends Error {
  constructor() {
    super('The ID token was signed with an unknown key');
    this.name = 'UnknownSigningKeyError';
  }
}

export function isSigningKey(value: unknown): value is SigningKey {
  if (!value || typeof value !== 'object') return false;
  const key = value as SigningKey;
  return (
    key.kty === 'RSA' &&
    typeof key.kid === 'string' &&
    typeof key.n === 'string' &&
    typeof key.e === 'string' &&
    (key.use === undefined || key.use === 'sig') &&
    (key.alg === undefined || key.alg === 'RS256')
  );
}

export function verifyIdToken(
  token: string,
  expected: { keys: SigningKey[]; issuer: string; clientId: string; nonce: string }
): Record<string, unknown> {
  const keyId = jwt.decode(token, { complete: true })?.header.kid;
  const key = expected.keys.find(candidate => candidate.kid === keyId);
  if (!keyId || !key) throw new UnknownSigningKeyError();

  const claims = jwt.verify(token, createPublicKey({ key, format: 'jwk' }), {
    algorithms: ['RS256'],
    issuer: expected.issuer,
    audience: expected.clientId,
    nonce: expected.nonce,
    clockTolerance: 60,
  });
  if (typeof claims === 'string' || typeof claims.exp !== 'number' || !claims.sub) {
    throw new Error('The ID token is missing a required claim');
  }
  const authorizedParty: unknown = claims.azp;
  if (authorizedParty !== undefined && authorizedParty !== expected.clientId) {
    throw new Error('The ID token was issued to another application');
  }
  return claims;
}
