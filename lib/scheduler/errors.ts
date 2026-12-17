/**
 * Provider HTTP failure with structured status metadata for retry policy.
 * The response shape intentionally matches the subset consumed by RetryHandler.
 */
export class PlatformHttpError extends Error {
  readonly response: { status: number; data?: { message?: string } };

  constructor(platformName: string, status: number, message?: string) {
    const providerMessage = message?.trim();
    super(
      providerMessage
        ? `${platformName} API error: ${status} - ${providerMessage}`
        : `${platformName} API error: ${status}`
    );
    this.name = 'PlatformHttpError';
    this.response = {
      status,
      data: providerMessage ? { message: providerMessage } : undefined,
    };
  }
}
