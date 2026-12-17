import { z } from 'zod';
import { decryptSecret, encryptSecret } from '@/lib/platforms/x/crypto';

const FLOW_PURPOSE = 'tiktok-oauth-flow';

const flowPayloadSchema = z.object({
  state: z.string().min(32).max(500),
  userId: z.string().min(1),
  expiresAt: z.number().int().positive(),
});

export type TikTokOAuthFlowPayload = z.infer<typeof flowPayloadSchema>;

export function sealTikTokOAuthFlow(payload: TikTokOAuthFlowPayload): string {
  return encryptSecret(JSON.stringify(flowPayloadSchema.parse(payload)), FLOW_PURPOSE);
}

export function openTikTokOAuthFlow(value: string): TikTokOAuthFlowPayload | null {
  try {
    const payload = flowPayloadSchema.parse(JSON.parse(decryptSecret(value, FLOW_PURPOSE)));
    return payload.expiresAt > Date.now() ? payload : null;
  } catch {
    return null;
  }
}
