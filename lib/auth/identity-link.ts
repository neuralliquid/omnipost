/**
 * Lets someone already signed in to OmniPost, for example with a password, add
 * their Mystira Identity sign-in to that same account. The link is sealed and
 * names the account, so nobody can make one for another person, and the sign-in
 * starts only in a browser where that account is the one signed in.
 */
import { z } from 'zod';
import { decryptSecret, encryptSecret } from '@/lib/platforms/x/crypto';

const LINK_PURPOSE = 'identity-account-link';
const LINK_MAX_AGE_MS = 10 * 60_000;

const linkSchema = z.object({
  userId: z.string().min(1),
  /** Where to go when that Identity sign-in can't be used for this account. */
  mismatchPath: z.string().startsWith('/').max(500),
  /** Where to go when the person cancels that sign-in. */
  cancelledPath: z.string().startsWith('/').max(500),
  expiresAt: z.number().int().positive(),
});
export type IdentityLink = z.infer<typeof linkSchema>;

export function sealIdentityLink(
  userId: string,
  paths: Pick<IdentityLink, 'mismatchPath' | 'cancelledPath'>
): string {
  const link: IdentityLink = { userId, ...paths, expiresAt: Date.now() + LINK_MAX_AGE_MS };
  return encryptSecret(JSON.stringify(linkSchema.parse(link)), LINK_PURPOSE);
}

export function openIdentityLink(value: string): IdentityLink | null {
  try {
    const link = linkSchema.parse(JSON.parse(decryptSecret(value, LINK_PURPOSE)));
    return link.expiresAt > Date.now() ? link : null;
  } catch {
    return null;
  }
}
