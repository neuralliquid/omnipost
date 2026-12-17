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

/**
 * A provider accepted a post but OmniPost could not confirm the final result.
 * It is not retryable: starting again could publish the post twice.
 */
export class PublishUnconfirmedError extends Error {
  readonly retryable = false;

  constructor(
    readonly code: 'PUBLISH_UNCONFIRMED',
    message: string,
    readonly providerReference?: string
  ) {
    super(message);
    this.name = 'PublishUnconfirmedError';
  }
}

/**
 * The provider account connected now is not the one the post was scheduled for.
 * It is not retryable: the post must not go to another account's feed.
 */
export class AccountChangedError extends Error {
  readonly code = 'ACCOUNT_CHANGED';
  readonly retryable = false;

  constructor(platformLabel: string) {
    super(
      `The connected ${platformLabel} account changed after this post was scheduled. Schedule it again to post from the account that is connected now.`
    );
    this.name = 'AccountChangedError';
  }
}
