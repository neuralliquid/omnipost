/** @jest-environment node */

import { generateKeyPairSync, type KeyObject } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import jwt from 'jsonwebtoken';
import {
  clearProvidersCache,
  getAvailableProviders,
  handleAuthCallback,
  initiateExternalAuth,
} from '../../lib/auth/identity-provider';

const ISSUER = 'https://identity.celladore.example';
const CALLBACK = 'https://omnipost.example.test/api/auth/callback/celladore';
const originalEnvironment = { ...process.env };
const originalFetch = globalThis.fetch;
const pair = () => generateKeyPairSync('rsa', { modulusLength: 2048 });
const current = pair();
const other = pair();

const publish = (key: KeyObject, kid: string) => ({
  ...key.export({ format: 'jwk' }),
  kid,
  use: 'sig',
  alg: 'RS256',
});

let advertisedIssuer: string;
let keys: unknown[];
let idToken: string;
let userInfo: Record<string, unknown>;

function sign(claims: Record<string, unknown> = {}, key = current.privateKey, kid = 'k1') {
  return jwt.sign(
    { sub: 'person-1', nonce: 'nonce-1', email: 'a@example.test', email_verified: true, ...claims },
    key,
    {
      algorithm: 'RS256',
      keyid: kid,
      expiresIn: 300,
      ...(claims.iss ? {} : { issuer: `${ISSUER}/` }),
      ...(claims.aud ? {} : { audience: 'omnipost-web' }),
    }
  );
}

const callback = (nonce?: string) =>
  handleAuthCallback('celladore', 'code', CALLBACK, 'verifier', nonce);

describe('signing in with Celladore Identity', () => {
  beforeEach(() => {
    process.env.MYSTIRA_IDENTITY_ENABLED = 'false';
    process.env.CELLADORE_IDENTITY_MODE = 'link';
    process.env.CELLADORE_IDENTITY_ISSUER_URL = `${ISSUER}/`;
    process.env.CELLADORE_IDENTITY_CLIENT_ID = 'omnipost-web';
    process.env.CELLADORE_IDENTITY_CLIENT_SECRET = 'secret';
    delete process.env.PHOENIX_VAULT_URL;
    advertisedIssuer = `${ISSUER}/`;
    keys = [publish(current.publicKey, 'k1')];
    idToken = sign();
    userInfo = { sub: 'person-1', name: 'Person One' };
    for (const method of ['warn', 'error'] as const) {
      jest.spyOn(console, method).mockImplementation(() => undefined);
    }
    globalThis.fetch = (async (input: unknown) => {
      const url = String(input);
      const body = url.endsWith('/openid-configuration')
        ? {
            issuer: advertisedIssuer,
            authorization_endpoint: `${ISSUER}/connect/authorize`,
            token_endpoint: `${ISSUER}/connect/token`,
            userinfo_endpoint: `${ISSUER}/connect/userinfo`,
            jwks_uri: `${ISSUER}/jwks`,
          }
        : url.endsWith('/jwks')
          ? { keys }
          : url.endsWith('/token')
            ? { access_token: 'access', id_token: idToken }
            : userInfo;
      return { ok: true, status: 200, json: async () => body } as Response;
    }) as typeof fetch;
    clearProvidersCache();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    globalThis.fetch = originalFetch;
    process.env = { ...originalEnvironment };
  });

  test('is offered only while the issuer matches and publishes a key', async () => {
    expect((await getAvailableProviders()).map(({ id }) => id)).toEqual(['celladore']);

    clearProvidersCache();
    advertisedIssuer = 'https://identity.mystira.app/';
    expect(await getAvailableProviders()).toEqual([]);

    advertisedIssuer = `${ISSUER}/`;
    keys = [];
    expect(await getAvailableProviders()).toEqual([]);
  });

  test('sends a nonce, and asks who the person is when adding a sign-in', async () => {
    const started = await initiateExternalAuth('celladore', CALLBACK, 'state', 'challenge', {
      nonce: 'nonce-1',
      reauthenticate: true,
    });
    const url = new URL(started?.redirectUrl ?? '');
    expect(url.searchParams.get('nonce')).toBe('nonce-1');
    expect(url.searchParams.get('prompt')).toBe('login');
    expect(url.searchParams.get('redirect_uri')).toBe(CALLBACK);
    expect(await initiateExternalAuth('celladore', CALLBACK, 'state', 'challenge')).toBeNull();
  });

  test('Mystira Identity asks for a fresh sign-in only once there are two providers', async () => {
    process.env.MYSTIRA_IDENTITY_ENABLED = 'true';
    process.env.MYSTIRA_IDENTITY_ISSUER_URL = 'https://identity.mystira.example';
    process.env.MYSTIRA_IDENTITY_CLIENT_ID = 'omnipost';
    process.env.MYSTIRA_IDENTITY_CLIENT_SECRET = 'mystira-secret';
    advertisedIssuer = 'https://identity.mystira.example/';
    const prompt = async () => {
      const started = await initiateExternalAuth('mystira', CALLBACK, 'state', 'challenge', {
        reauthenticate: true,
      });
      return new URL(started?.redirectUrl ?? '').searchParams.get('prompt');
    };
    await expect(prompt()).resolves.toBe('login');
    process.env.CELLADORE_IDENTITY_MODE = 'off';
    await expect(prompt()).resolves.toBeNull();
  });

  test('takes the person from the signed token', async () => {
    expect(await callback('nonce-1')).toMatchObject({
      success: true,
      user: { externalId: 'person-1', email: 'a@example.test', provider: 'celladore' },
    });
  });

  test('ignores details about somebody else and an unverified email', async () => {
    userInfo = { sub: 'person-2', name: 'Someone Else' };
    idToken = sign({ email_verified: false });
    const result = await callback('nonce-1');
    expect(result.user?.externalId).toBe('person-1');
    expect(result.user?.name).not.toBe('Someone Else');
    expect(result.user?.email).toMatch(/^[0-9a-f]{16}@identity\.celladoresystems\.com$/);
  });

  test('accepts a key the issuer has just added', async () => {
    await getAvailableProviders();
    keys = [publish(other.publicKey, 'k2')];
    idToken = sign({}, other.privateKey, 'k2');
    expect((await callback('nonce-1')).success).toBe(true);
  });

  test.each([
    ['another key', () => sign({}, other.privateKey)],
    ['an unknown key', () => sign({}, other.privateKey, 'k9')],
    ['another issuer', () => sign({ iss: 'https://identity.mystira.app/' })],
    ['another application', () => sign({ aud: 'baton-web' })],
    ['another sign-in', () => sign({ nonce: 'nonce-2' })],
    ['another authorized party', () => sign({ azp: 'baton-web' })],
  ])('refuses a token for or from %s', async (_, token) => {
    idToken = token();
    expect((await callback('nonce-1')).success).toBe(false);
  });

  test('refuses a sign-in without a nonce', async () => {
    expect((await callback()).success).toBe(false);
  });
});
