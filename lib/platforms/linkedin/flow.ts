import { z } from 'zod';
import { decryptSecret, encryptSecret } from '@/lib/platforms/x/crypto';

const flowPayloadSchema = z.object({
  state: z.string().min(32).max(500),
  userId: z.string().min(1),
  expiresAt: z.number().int().positive(),
  /**
   * The stored connection's revision when Connect started, or null when there was
   * none. The callback saves only if it is unchanged, so a Disconnect made while
   * the member was on LinkedIn is not undone.
   */
  baseline: z.string().min(1).max(64).nullable(),
});

export type LinkedInOAuthFlowPayload = z.infer<typeof flowPayloadSchema>;

export function sealLinkedInOAuthFlow(payload: LinkedInOAuthFlowPayload): string {
  return encryptSecret(JSON.stringify(flowPayloadSchema.parse(payload)), 'linkedin-oauth-flow');
}

export function openLinkedInOAuthFlow(value: string): LinkedInOAuthFlowPayload | null {
  try {
    const payload = flowPayloadSchema.parse(
      JSON.parse(decryptSecret(value, 'linkedin-oauth-flow'))
    );
    return payload.expiresAt > Date.now() ? payload : null;
  } catch {
    return null;
  }
}
