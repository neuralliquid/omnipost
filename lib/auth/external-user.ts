import { createHash, randomBytes } from 'crypto';
import bcrypt from 'bcryptjs';
import { Prisma, type PrismaClient } from '@prisma/client';

export interface ExternalUserInput {
  provider: string;
  externalId: string;
  email: string;
  name: string;
}

export interface ResolvedExternalUser {
  id: string;
  username: string;
  role: string;
  isNew: boolean;
}

export class ExternalIdentityEmailConflictError extends Error {
  constructor() {
    super('An account with this email already exists and must be linked explicitly');
    this.name = 'ExternalIdentityEmailConflictError';
  }
}

/** The sign-in has no account, and its provider may not create one. */
export class ExternalIdentityUnknownError extends Error {
  constructor() {
    super('That sign-in has no OmniPost account');
    this.name = 'ExternalIdentityUnknownError';
  }
}

/** The Identity sign-in belongs to another account, or this account already uses a different one. */
export class ExternalIdentityMismatchError extends Error {
  constructor() {
    super('That sign-in cannot be used with this OmniPost account');
    this.name = 'ExternalIdentityMismatchError';
  }
}

function identityKey(provider: string, externalId: string) {
  return { provider_externalId: { provider, externalId } };
}

function stableUsername(name: string, email: string, provider: string, externalId: string): string {
  const preferred = name.trim() || email.split('@')[0] || 'user';
  const base =
    preferred
      .normalize('NFKD')
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 16) || 'user';
  const suffix = createHash('sha256')
    .update(`${provider}\0${externalId}`)
    .digest('hex')
    .slice(0, 10);
  return `${base}-${suffix}`;
}

async function findIdentity(client: PrismaClient, provider: string, externalId: string) {
  return client.externalIdentity.findUnique({
    where: identityKey(provider, externalId),
    select: {
      user: { select: { id: true, username: true, role: true } },
    },
  });
}

async function findEmailOwner(client: PrismaClient, email: string) {
  return client.user.findFirst({
    where: { email: { equals: email, mode: 'insensitive' } },
    select: { id: true },
  });
}

/** Resolve one provider subject to a durable local owner before signing a session. */
export async function resolveExternalUser(
  client: PrismaClient,
  input: ExternalUserInput,
  options: { mayCreate?: boolean } = {}
): Promise<ResolvedExternalUser> {
  const provider = input.provider.trim().toLowerCase();
  const externalId = input.externalId.trim();
  const email = input.email.trim().toLowerCase();
  if (!provider || !externalId || !email) {
    throw new Error('External identity is missing a provider, subject, or email');
  }

  const existing = await findIdentity(client, provider, externalId);
  if (existing) {
    return { ...existing.user, isNew: false };
  }
  if (options.mayCreate === false) throw new ExternalIdentityUnknownError();

  // Linking solely by an email claim could attach an attacker-controlled
  // provider identity to a local password account. Require an explicit linking
  // flow instead.
  if (await findEmailOwner(client, email)) {
    throw new ExternalIdentityEmailConflictError();
  }

  const username = stableUsername(input.name, email, provider, externalId);
  const passwordHash = await bcrypt.hash(randomBytes(32).toString('base64url'), 10);

  try {
    const created = await client.user.create({
      data: {
        username,
        email,
        passwordHash,
        role: 'user',
        externalIdentities: { create: { provider, externalId } },
      },
      select: { id: true, username: true, role: true },
    });
    return { ...created, isNew: true };
  } catch (error) {
    // A concurrent callback for the same provider subject may win the unique
    // constraint. Resolve that durable winner rather than minting two owners.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const winner = await findIdentity(client, provider, externalId);
      if (winner) {
        return { ...winner.user, isNew: false };
      }
      if (await findEmailOwner(client, email)) {
        throw new ExternalIdentityEmailConflictError();
      }
    }
    throw error;
  }
}

/**
 * Adds a provider sign-in to the account that asked for it. The caller must have
 * checked that this account is the one signed in; the email is not compared,
 * because the person has shown they hold both.
 */
export async function linkExternalUser(
  client: PrismaClient,
  userId: string,
  input: Pick<ExternalUserInput, 'provider' | 'externalId'>
): Promise<ResolvedExternalUser> {
  const provider = input.provider.trim().toLowerCase();
  const externalId = input.externalId.trim();
  if (!provider || !externalId) {
    throw new Error('External identity is missing a provider or subject');
  }
  const own = (user: Omit<ResolvedExternalUser, 'isNew'>): ResolvedExternalUser => {
    if (user.id !== userId) throw new ExternalIdentityMismatchError();
    return { ...user, isNew: false };
  };

  const existing = await findIdentity(client, provider, externalId);
  if (existing) return own(existing.user);

  // phoenix-vault ties connections to one Identity person, so a second one
  // would lose sight of the accounts connected with the first.
  const other = await client.externalIdentity.findFirst({
    where: { provider, userId },
    select: { id: true },
  });
  if (other) throw new ExternalIdentityMismatchError();

  try {
    const created = await client.externalIdentity.create({
      data: { provider, externalId, userId },
      select: { user: { select: { id: true, username: true, role: true } } },
    });
    return own(created.user);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      // Someone linked this sign-in, or this account linked another one, meanwhile.
      const winner = await findIdentity(client, provider, externalId);
      if (winner) return own(winner.user);
      throw new ExternalIdentityMismatchError();
    }
    throw error;
  }
}
