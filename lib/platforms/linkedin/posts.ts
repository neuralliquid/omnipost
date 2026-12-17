import { LinkedInRequestError, withLinkedInTimeout } from './oauth';

/** LinkedIn Posts API version (YYYYMM). LinkedIn supports each version for about a year. */
export function linkedInApiVersion(): string {
  const configured = process.env.LINKEDIN_API_VERSION?.trim();
  return configured && /^\d{6}$/.test(configured) ? configured : '202611';
}

const LITTLE_TEXT_RESERVED = /[\\|{}@[\]()<>#*_~]/g;

/**
 * Post commentary uses LinkedIn's "little text" format, where characters such
 * as ( ) # @ * _ are markup. Escape them so the post reads as written, and keep
 * hashtags as real hashtags.
 */
export function toLinkedInCommentary(text: string): string {
  return text
    .split(/(#[\p{L}\p{N}_]+)/u)
    .map(part => {
      if (/^#[\p{L}\p{N}_]+$/u.test(part)) {
        return `{hashtag|\\#|${part.slice(1).replace(LITTLE_TEXT_RESERVED, '\\$&')}}`;
      }
      return part.replace(LITTLE_TEXT_RESERVED, '\\$&');
    })
    .join('');
}

export interface LinkedInPostResult {
  id: string;
  url: string;
}

/** Publishes a text post to the member's own feed. */
export async function publishLinkedInMemberPost(input: {
  accessToken: string;
  memberId: string;
  text: string;
}): Promise<LinkedInPostResult> {
  const body = {
    author: `urn:li:person:${input.memberId}`,
    commentary: toLinkedInCommentary(input.text),
    visibility: 'PUBLIC',
    distribution: {
      feedDistribution: 'MAIN_FEED',
      targetEntities: [],
      thirdPartyDistributionChannels: [],
    },
    lifecycleState: 'PUBLISHED',
    isReshareDisabledByAuthor: false,
  };

  return withLinkedInTimeout(async signal => {
    const response = await fetch('https://api.linkedin.com/rest/posts', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
        'Content-Type': 'application/json',
        'LinkedIn-Version': linkedInApiVersion(),
        'X-Restli-Protocol-Version': '2.0.0',
      },
      body: JSON.stringify(body),
      cache: 'no-store',
      signal,
    });
    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as { message?: unknown } | null;
      throw new LinkedInRequestError(
        response.status,
        undefined,
        typeof payload?.message === 'string' ? payload.message.slice(0, 300) : undefined
      );
    }
    const id = response.headers.get('x-restli-id') ?? response.headers.get('x-linkedin-id');
    if (!id) {
      throw new Error('LinkedIn accepted the post but returned no post id');
    }
    return { id, url: `https://www.linkedin.com/feed/update/${id}` };
  });
}
