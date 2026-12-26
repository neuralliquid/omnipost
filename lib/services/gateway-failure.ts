import { isGatewayEnabled, type SluiceResponse } from '@/lib/clients/sluice-gateway';

/**
 * Turn a failed Sluice call into something a member can read. The gateway's own words go to the
 * log only. A used-up budget counts as 429 whatever status the gateway gave it.
 */
export function gatewayFailure(
  operation: string,
  result: SluiceResponse<string>
): { success: false; error: string; statusCode: number } {
  console.error('[%s] Sluice error:', operation, result.statusCode, result.error);

  if (result.reason || result.statusCode === 429) {
    return {
      success: false,
      error: 'The AI service is busy or its budget is used up. Try again later.',
      statusCode: 429,
    };
  }
  // Sluice itself can answer 503 too, and that is an outage rather than missing setup.
  if (!isGatewayEnabled()) {
    return { success: false, error: 'AI is not set up yet', statusCode: 503 };
  }
  return {
    success: false,
    error: 'The AI service could not do this right now',
    statusCode: 502,
  };
}
