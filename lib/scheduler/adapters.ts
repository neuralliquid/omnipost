/**
 * Platform Adapters
 * Platform-specific implementations for content publishing
 */

import {
  PlatformAdapter,
  PlatformPublishContext,
  PlatformPublishResult,
  ValidationResult,
  ScheduledJob,
} from './types';
import { getPlatformConfig } from '@/lib/config/platforms';
import { AccountChangedError, PlatformHttpError } from './errors';
import {
  FACEBOOK_MAX_LENGTH,
  INSTAGRAM_MAX_LENGTH,
  publishToFacebook,
  publishToInstagram,
} from '@/lib/platforms/meta/publisher';
import { classifyTikTokMedia } from '@/lib/platforms/tiktok/publish';
import { publishToTikTok, TIKTOK_MAX_LENGTH } from '@/lib/platforms/tiktok/publisher';
import { TikTokRequestError } from '@/lib/platforms/tiktok/oauth';
import { getValidXAccessToken } from '@/lib/platforms/x/repository';
import { LinkedInRequestError } from '@/lib/platforms/linkedin/oauth';
import { isLinkedInPagesEnabled } from '@/lib/platforms/linkedin/pages';
import { getLinkedInPagePublishingAccount } from '@/lib/platforms/linkedin/page-repository';
import { publishLinkedInMemberPost, publishLinkedInPagePost } from '@/lib/platforms/linkedin/posts';
import {
  getLinkedInPublishingAccount,
  type LinkedInPublishingAccount,
  markLinkedInAuthorizationRejected,
} from '@/lib/platforms/linkedin/repository';
import { getVaultPublishingAccount, type VaultPublishingAccount } from '@/lib/vault/accounts';
import { VAULT_HELD_ACCOUNT, VAULT_HELD_TOKEN } from '@/lib/vault/held-token';
import { PinterestSandboxClient } from '@/lib/platforms/pinterest/sandbox';
import { generatePlatformPostId } from '@/lib/utils/id';

export { PlatformHttpError };

/**
 * Error class for partial thread publish failures
 * Thrown when some tweets in a thread are published but later ones fail
 */
export class PartialPublishError extends Error {
  constructor(
    message: string,
    public readonly partialResult: {
      tweetIds: string[];
      error: Error;
    }
  ) {
    super(message);
    this.name = 'PartialPublishError';
  }
}

/** X counts every http(s) link as this many characters, whatever its real length. */
export const X_LINK_LENGTH = 23;

const X_LINK_PATTERN = /https?:\/\/\S+/gi;

/**
 * Length of a post as X counts it against the 280-character limit: each http(s) link
 * counts as {@link X_LINK_LENGTH} characters.
 */
export function getXWeightedLength(text: string): number {
  return text.replaceAll(X_LINK_PATTERN, 'x'.repeat(X_LINK_LENGTH)).length;
}

/**
 * Base adapter with common functionality
 */
abstract class BasePlatformAdapter implements PlatformAdapter {
  abstract platformId: string;
  abstract getMaxLength(): number;

  /** Length of text as the platform counts it against {@link getMaxLength}. */
  protected measureLength(text: string): number {
    return text.length;
  }

  abstract publish(content: ScheduledJob['content']): Promise<PlatformPublishResult>;

  validateContent(content: ScheduledJob['content']): ValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];
    const maxLength = this.getMaxLength();

    if (!content.text || content.text.trim().length === 0) {
      errors.push('Content text is required');
    }

    const length = content.text ? this.measureLength(content.text) : 0;
    if (length > maxLength) {
      errors.push(`Content exceeds maximum length of ${maxLength} characters (${length})`);
    }

    if (content.hashtags && content.hashtags.length > 10) {
      warnings.push('Using more than 10 hashtags may reduce engagement');
    }

    return {
      valid: errors.length === 0,
      errors,
      warnings,
    };
  }

  /**
   * Simulate API call for development
   * NOTE: Uses Math.random() intentionally - only for development simulation
   * and mock IDs, not security-sensitive operations
   */
  protected async simulatePublish(
    content: ScheduledJob['content'],
    platformName: string
  ): Promise<PlatformPublishResult> {
    // Simulate network delay (random delay is acceptable for simulation purposes)
    // NOSONAR: Math.random() is safe here - used only for dev simulation timing, not security
    await new Promise(resolve => setTimeout(resolve, 500 + Math.random() * 1000)); // NOSONAR

    // Generate mock response using secure ID generation
    const postId = generatePlatformPostId(this.platformId);

    return {
      id: postId,
      url: this.getMockUrl(postId),
      platformData: {
        platform: platformName,
        text: content.text,
        createdAt: new Date().toISOString(),
      },
    };
  }

  protected abstract getMockUrl(postId: string): string;
}

/**
 * Twitter/X Adapter
 */
export class TwitterAdapter extends BasePlatformAdapter {
  platformId = 'twitter';

  constructor(
    private readonly resolveAccessToken: typeof getValidXAccessToken = getValidXAccessToken,
    private readonly resolveVaultAccount: typeof getVaultPublishingAccount = getVaultPublishingAccount
  ) {
    super();
  }

  getMaxLength(): number {
    return 280;
  }

  protected measureLength(text: string): number {
    return getXWeightedLength(text);
  }

  async publish(
    content: ScheduledJob['content'],
    context?: PlatformPublishContext
  ): Promise<PlatformPublishResult> {
    const config = getPlatformConfig('twitter');

    if (process.env.NODE_ENV === 'production') {
      if (!context?.userId) throw new Error('X account owner is required');
      const vault = await this.resolveVaultAccount(context.userId, 'twitter');
      if (vault) {
        if (context.targetAccountId && vault.accountId !== context.targetAccountId) {
          throw new AccountChangedError('X');
        }
        return this.publishToTwitter(content, {
          apiUrl: 'https://api.x.com/2/tweets',
          apiKey: VAULT_HELD_TOKEN,
          fetchImpl: vault.fetchImpl,
        });
      }
      const accessToken = await this.resolveAccessToken(context.userId);
      return this.publishToTwitter(content, {
        apiUrl: config?.apiUrl ?? 'https://api.x.com/2/tweets',
        apiKey: accessToken,
        fetchImpl: fetch,
      });
    }

    // Development: simulate
    return this.simulatePublish(content, 'Twitter');
  }

  private async publishToTwitter(
    content: ScheduledJob['content'],
    config: { apiUrl: string; apiKey: string; fetchImpl: typeof fetch }
  ): Promise<PlatformPublishResult> {
    // Handle threads
    if (content.isThread && content.threadParts) {
      return this.publishThread(content, config);
    }

    // Single tweet
    const response = await config.fetchImpl(config.apiUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        text: this.formatContent(content),
      }),
    });

    if (!response.ok) {
      throw new PlatformHttpError('X', response.status, response.statusText);
    }

    const data = await response.json();

    return {
      id: data.data?.id || data.id,
      url: `https://x.com/i/web/status/${data.data?.id || data.id}`,
      platformData: data,
    };
  }

  private async publishThread(
    content: ScheduledJob['content'],
    config: { apiUrl: string; apiKey: string; fetchImpl: typeof fetch }
  ): Promise<PlatformPublishResult> {
    const tweetIds: string[] = [];
    let replyToId: string | undefined;

    try {
      for (const part of content.threadParts!) {
        const response = await config.fetchImpl(config.apiUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${config.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            text: part.text,
            reply: replyToId ? { in_reply_to_tweet_id: replyToId } : undefined,
          }),
        });

        if (!response.ok) {
          const error = new PlatformHttpError('X', response.status, response.statusText);
          // If we have already posted some tweets, throw a partial publish error
          if (tweetIds.length > 0) {
            throw new PartialPublishError(
              `Thread partially published: ${tweetIds.length} tweets posted before failure`,
              { tweetIds, error }
            );
          }
          throw error;
        }

        const data = await response.json();
        const tweetId = data.data?.id || data.id;
        tweetIds.push(tweetId);
        replyToId = tweetId;
      }

      return {
        id: tweetIds[0],
        url: `https://x.com/i/web/status/${tweetIds[0]}`,
        platformData: { tweetIds, isThread: true },
      };
    } catch (error) {
      // Re-throw PartialPublishError as-is
      if (error instanceof PartialPublishError) {
        throw error;
      }

      // If we have posted some tweets but caught a different error, wrap it
      if (tweetIds.length > 0) {
        throw new PartialPublishError(
          `Thread partially published: ${tweetIds.length} tweets posted before failure`,
          { tweetIds, error: error as Error }
        );
      }

      throw error;
    }
  }

  private formatContent(content: ScheduledJob['content']): string {
    let text = content.text;

    // Add hashtags if space allows
    if (content.hashtags && content.hashtags.length > 0) {
      const hashtags = content.hashtags.map(h => (h.startsWith('#') ? h : `#${h}`)).join(' ');
      if (this.measureLength(`${text}\n\n${hashtags}`) <= this.getMaxLength()) {
        text = `${text}\n\n${hashtags}`;
      }
    }

    return text;
  }

  protected getMockUrl(postId: string): string {
    return `https://twitter.com/user/status/${postId}`;
  }

  validateContent(content: ScheduledJob['content']): ValidationResult {
    const result = super.validateContent(content);

    // Thread validation
    if (content.isThread && content.threadParts) {
      for (let i = 0; i < content.threadParts.length; i++) {
        const part = content.threadParts[i];
        if (this.measureLength(part.text) > this.getMaxLength()) {
          result.errors.push(`Thread part ${i + 1} exceeds ${this.getMaxLength()} characters`);
          result.valid = false;
        }
      }
    }

    return result;
  }
}

/** The error to report for a refused LinkedIn post. A 401 also marks the login as expired. */
async function linkedInPublishError(
  error: unknown,
  label: string,
  account: LinkedInPublishingAccount,
  markRejected: typeof markLinkedInAuthorizationRejected
): Promise<unknown> {
  if (!(error instanceof LinkedInRequestError)) return error;
  if (error.status === 401) {
    await markRejected(account).catch(markError => {
      console.warn(`[${label}] Could not mark the rejected authorization`, {
        error: markError instanceof Error ? markError.message : 'Unknown error',
      });
    });
  }
  return new PlatformHttpError(label, error.status, error.providerMessage);
}

/**
 * LinkedIn Adapter
 */
export class LinkedInAdapter extends BasePlatformAdapter {
  platformId = 'linkedin';

  constructor(
    private readonly resolveAccount: typeof getLinkedInPublishingAccount = getLinkedInPublishingAccount,
    private readonly publishPost: typeof publishLinkedInMemberPost = publishLinkedInMemberPost,
    private readonly markRejected: typeof markLinkedInAuthorizationRejected = markLinkedInAuthorizationRejected,
    private readonly resolveVaultAccount: typeof getVaultPublishingAccount = getVaultPublishingAccount
  ) {
    super();
  }

  getMaxLength(): number {
    return 3000;
  }

  validateContent(content: ScheduledJob['content']): ValidationResult {
    const result = super.validateContent(content);
    const maxLength = this.getMaxLength();
    const rawLength = content.text ? this.measureLength(content.text) : 0;
    const formattedLength = this.measureLength(this.formatContent(content));
    // The raw-text check above already reports text that is too long by itself.
    if (rawLength <= maxLength && formattedLength > maxLength) {
      result.errors.push(
        `Content with hashtags exceeds maximum length of ${maxLength} characters (${formattedLength})`
      );
      result.valid = false;
    }
    if (content.mediaUrls && content.mediaUrls.length > 0) {
      result.errors.push('LinkedIn posts with images or videos are not supported yet');
      result.valid = false;
    }
    return result;
  }

  async publish(
    content: ScheduledJob['content'],
    context?: PlatformPublishContext
  ): Promise<PlatformPublishResult> {
    if (content.mediaUrls && content.mediaUrls.length > 0) {
      // Publishing text alone would report success while dropping the approved media.
      throw new PlatformHttpError(
        'LinkedIn',
        400,
        'LinkedIn posts with images or videos are not supported yet'
      );
    }
    if (process.env.NODE_ENV === 'production') {
      if (!context?.userId) throw new Error('LinkedIn account owner is required');
      const vault = await this.resolveVaultAccount(context.userId, 'linkedin');
      if (vault) {
        return this.publishThroughVault(content, vault, context.targetAccountId);
      }
      const account = await this.resolveAccount(context.userId);
      if (context.targetAccountId && account.memberId !== context.targetAccountId) {
        throw new AccountChangedError('LinkedIn');
      }
      try {
        const post = await this.publishPost({
          accessToken: account.accessToken,
          memberId: account.memberId,
          text: this.formatContent(content),
        });
        return { id: post.id, url: post.url, platformData: { id: post.id } };
      } catch (error) {
        throw await linkedInPublishError(error, 'LinkedIn', account, this.markRejected);
      }
    }

    return this.simulatePublish(content, 'LinkedIn');
  }

  private async publishThroughVault(
    content: ScheduledJob['content'],
    vault: VaultPublishingAccount,
    targetAccountId?: string
  ): Promise<PlatformPublishResult> {
    if (targetAccountId && vault.accountId !== targetAccountId) {
      throw new AccountChangedError('LinkedIn');
    }
    try {
      const post = await this.publishPost({
        accessToken: VAULT_HELD_TOKEN,
        // The vault fills in the author itself, whatever is sent here.
        memberId: VAULT_HELD_ACCOUNT,
        text: this.formatContent(content),
        fetchImpl: vault.fetchImpl,
      });
      return { id: post.id, url: post.url, platformData: { id: post.id } };
    } catch (error) {
      if (!(error instanceof LinkedInRequestError)) throw error;
      throw new PlatformHttpError('LinkedIn', error.status, error.providerMessage);
    }
  }

  formatContent(content: ScheduledJob['content']): string {
    let text = content.text;

    // LinkedIn prefers fewer hashtags
    if (content.hashtags && content.hashtags.length > 0) {
      const hashtags = content.hashtags
        .slice(0, 5)
        .map(h => (h.startsWith('#') ? h : `#${h}`))
        .join(' ');
      text = `${text}\n\n${hashtags}`;
    }

    return text;
  }

  protected getMockUrl(postId: string): string {
    return `https://www.linkedin.com/feed/update/${postId}`;
  }
}

/**
 * LinkedIn company Page adapter: the same text rules as a profile post, published
 * as the Page the owner chose, through the Page connection's own login.
 */
export class LinkedInPageAdapter extends LinkedInAdapter {
  platformId = 'linkedin-page';

  constructor(
    private readonly resolvePage: typeof getLinkedInPagePublishingAccount = getLinkedInPagePublishingAccount,
    private readonly publishAsPage: typeof publishLinkedInPagePost = publishLinkedInPagePost,
    private readonly markPageRejected: typeof markLinkedInAuthorizationRejected = markLinkedInAuthorizationRejected
  ) {
    super();
  }

  async publish(
    content: ScheduledJob['content'],
    context?: PlatformPublishContext
  ): Promise<PlatformPublishResult> {
    if (content.mediaUrls && content.mediaUrls.length > 0) {
      // Publishing text alone would report success while dropping the approved media.
      throw new PlatformHttpError(
        'LinkedIn Page',
        400,
        'LinkedIn posts with images or videos are not supported yet'
      );
    }
    if (process.env.NODE_ENV !== 'production') {
      return this.simulatePublish(content, 'LinkedIn Page');
    }
    if (!isLinkedInPagesEnabled()) {
      throw new PlatformHttpError(
        'LinkedIn Page',
        403,
        'Posting to LinkedIn Pages is switched off'
      );
    }
    if (!context?.userId) throw new Error('LinkedIn Page owner is required');
    const account = await this.resolvePage(context.userId);
    if (context.targetAccountId && account.memberId !== context.targetAccountId) {
      throw new AccountChangedError('LinkedIn Page');
    }
    try {
      const post = await this.publishAsPage({
        accessToken: account.accessToken,
        pageId: account.memberId,
        text: this.formatContent(content),
      });
      return { id: post.id, url: post.url, platformData: { id: post.id } };
    } catch (error) {
      throw await linkedInPublishError(error, 'LinkedIn Page', account, this.markPageRejected);
    }
  }
}

/** Instagram takes one image or video, or a carousel of up to ten. */
const INSTAGRAM_MAX_MEDIA = 10;

/**
 * Facebook Page adapter. In production it posts to the Page the owner
 * connected through Meta; elsewhere it simulates.
 */
export class FacebookAdapter extends BasePlatformAdapter {
  platformId = 'facebook';

  constructor(private readonly publishPost: typeof publishToFacebook = publishToFacebook) {
    super();
  }

  getMaxLength(): number {
    return FACEBOOK_MAX_LENGTH;
  }

  async publish(
    content: ScheduledJob['content'],
    context?: PlatformPublishContext
  ): Promise<PlatformPublishResult> {
    if (process.env.NODE_ENV === 'production') {
      if (!context?.userId) throw new Error('Facebook account owner is required');
      return this.publishPost(context.userId, content, {}, context.targetAccountId);
    }
    return this.simulatePublish(content, 'Facebook');
  }

  protected getMockUrl(postId: string): string {
    return `https://www.facebook.com/posts/${postId}`;
  }
}

/**
 * Instagram professional account adapter, published through the Page the
 * owner connected through Meta. Every Instagram post needs media.
 */
export class InstagramAdapter extends BasePlatformAdapter {
  platformId = 'instagram';

  constructor(private readonly publishPost: typeof publishToInstagram = publishToInstagram) {
    super();
  }

  getMaxLength(): number {
    return INSTAGRAM_MAX_LENGTH;
  }

  async publish(
    content: ScheduledJob['content'],
    context?: PlatformPublishContext
  ): Promise<PlatformPublishResult> {
    if (process.env.NODE_ENV === 'production') {
      if (!context?.userId) throw new Error('Instagram account owner is required');
      return this.publishPost(context.userId, content, {}, context.targetAccountId);
    }
    return this.simulatePublish(content, 'Instagram');
  }

  protected getMockUrl(postId: string): string {
    return `https://www.instagram.com/p/${postId}`;
  }

  validateContent(content: ScheduledJob['content']): ValidationResult {
    const result = super.validateContent(content);
    const mediaCount = content.mediaUrls?.length ?? 0;
    if (mediaCount === 0) {
      result.errors.push('Instagram posts require at least one image or video');
      result.valid = false;
    } else if (mediaCount > INSTAGRAM_MAX_MEDIA) {
      result.errors.push(`Instagram posts take at most ${INSTAGRAM_MAX_MEDIA} images or videos`);
      result.valid = false;
    }
    return result;
  }
}

/**
 * TikTok adapter. In production it posts through the owner's connected
 * TikTok account; until TikTok audits the app those posts are private.
 */
export class TikTokAdapter extends BasePlatformAdapter {
  platformId = 'tiktok';

  constructor(private readonly publishPost: typeof publishToTikTok = publishToTikTok) {
    super();
  }

  getMaxLength(): number {
    return TIKTOK_MAX_LENGTH;
  }

  async publish(
    content: ScheduledJob['content'],
    context?: PlatformPublishContext
  ): Promise<PlatformPublishResult> {
    if (process.env.NODE_ENV === 'production') {
      if (!context?.userId) throw new Error('TikTok account owner is required');
      return this.publishPost(context.userId, content, {}, context.targetAccountId);
    }
    return this.simulatePublish(content, 'TikTok');
  }

  protected getMockUrl(postId: string): string {
    return `https://www.tiktok.com/@user/video/${postId}`;
  }

  validateContent(content: ScheduledJob['content']): ValidationResult {
    const result = super.validateContent(content);
    if (!content.mediaUrls || content.mediaUrls.length === 0) {
      result.errors.push('TikTok posts require a video or photos');
      result.valid = false;
      return result;
    }
    try {
      classifyTikTokMedia(content.mediaUrls);
    } catch (error) {
      if (!(error instanceof TikTokRequestError)) throw error;
      result.errors.push(error.providerMessage ?? error.message);
      result.valid = false;
    }
    return result;
  }
}

/**
 * Pinterest's provider-operated sandbox. This adapter intentionally cannot be
 * pointed at the production API host.
 */
export class PinterestSandboxAdapter extends BasePlatformAdapter {
  platformId = 'pinterest';

  constructor(private readonly client?: PinterestSandboxClient) {
    super();
  }

  getMaxLength(): number {
    return 800;
  }

  async publish(content: ScheduledJob['content']): Promise<PlatformPublishResult> {
    const imageUrl = content.mediaUrls?.[0];
    if (!imageUrl) throw new Error('Pinterest Sandbox posts require an image URL');

    const pin = await (this.client ?? new PinterestSandboxClient()).createPin({
      title: content.text,
      description: this.formatContent(content),
      imageUrl,
    });

    return {
      id: pin.id,
      url: `https://www.pinterest.com/pin/${pin.id}/`,
      platformData: { ...pin, environment: 'sandbox' },
    };
  }

  validateContent(content: ScheduledJob['content']): ValidationResult {
    const result = super.validateContent(content);
    if (!content.mediaUrls?.[0]) {
      result.errors.push('Pinterest Sandbox posts require an image URL');
      result.valid = false;
    }
    return result;
  }

  private formatContent(content: ScheduledJob['content']): string {
    const hashtags = content.hashtags?.map(value => (value.startsWith('#') ? value : `#${value}`));
    return hashtags?.length ? `${content.text}\n\n${hashtags.join(' ')}` : content.text;
  }

  protected getMockUrl(postId: string): string {
    return `https://www.pinterest.com/pin/${postId}/`;
  }
}

/**
 * Adapter registry
 */
const adapters = new Map<string, PlatformAdapter>();
adapters.set('twitter', new TwitterAdapter());
adapters.set('linkedin', new LinkedInAdapter());
adapters.set('linkedin-page', new LinkedInPageAdapter());
adapters.set('facebook', new FacebookAdapter());
adapters.set('instagram', new InstagramAdapter());
adapters.set('tiktok', new TikTokAdapter());
adapters.set('pinterest', new PinterestSandboxAdapter());

/**
 * Get adapter for a platform
 */
export function getAdapter(platformId: string): PlatformAdapter | undefined {
  return adapters.get(platformId);
}

/**
 * Get all available adapters
 */
export function getAllAdapters(): PlatformAdapter[] {
  return Array.from(adapters.values());
}

/**
 * Register a custom adapter
 */
export function registerAdapter(adapter: PlatformAdapter): void {
  adapters.set(adapter.platformId, adapter);
}
