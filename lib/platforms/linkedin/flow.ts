import { z } from 'zod';
import { decryptSecret, encryptSecret } from '@/lib/platforms/x/crypto';

const flowPayloadSchema = z.object({
  state: z.string().min(32).max(500),
  userId: z.string().min(1),
  expiresAt: z.number().int().positive(),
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
