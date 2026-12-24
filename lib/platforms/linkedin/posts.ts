import { PlatformHttpError, PublishUnconfirmedError } from '@/lib/scheduler/errors';
import { LinkedInRequestError, withLinkedInTimeout } from './oauth';

/** LinkedIn Posts API version (YYYYMM). LinkedIn supports each version for about a year. */
export function linkedInApiVersion(): string {
  const configured = process.env.LINKEDIN_API_VERSION?.trim();
  return configured && /^\d{6}$/.test(configured) ? configured : '202611';
}

const LITTLE_TEXT_RESERVED = /[\\|{}@[\]()<>#*_~]/g;

const URL_PATTERN = /https?:\/\/[^\s<>]+/giu;
const HASHTAG_PATTERN = /(^|[^\p{L}\p{N}_&/])#([\p{L}\p{N}_]+)/gu;

function escapeLittleText(text: string): string {
  return text.replace(LITTLE_TEXT_RESERVED, '\\$&');
}

function convertSegment(text: string): string {
  let result = '';
  let last = 0;
  for (const match of text.matchAll(HASHTAG_PATTERN)) {
    const start = match.index ?? 0;
    const prefix = match[1];
    result += escapeLittleText(text.slice(last, start + prefix.length));
    result += `{hashtag|\\#|${escapeLittleText(match[2])}}`;
    last = start + match[0].length;
  }
  return result + escapeLittleText(text.slice(last));
}

/**
 * Post commentary uses LinkedIn's "little text" format, where characters such
 * as ( ) # @ * _ are markup. Escape them so the post reads as written, and keep
 * standalone hashtags as real hashtags. A # inside a link (such as a page anchor)
 * stays part of the link.
 */
export function toLinkedInCommentary(text: string): string {
  let result = '';
  let last = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    const start = match.index ?? 0;
    result += convertSegment(text.slice(last, start));
    result += escapeLittleText(match[0]);
    last = start + match[0].length;
  }
  return result + convertSegment(text.slice(last));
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
  fetchImpl?: typeof fetch;
}): Promise<LinkedInPostResult> {
  const { memberId, ...post } = input;
  return publishLinkedInPost({ ...post, author: `urn:li:person:${memberId}` });
}

/** Publishes a text post as a company Page the member administers. */
export async function publishLinkedInPagePost(input: {
  accessToken: string;
  pageId: string;
  text: string;
  fetchImpl?: typeof fetch;
}): Promise<LinkedInPostResult> {
  const { pageId, ...post } = input;
  return publishLinkedInPost({ ...post, author: `urn:li:organization:${pageId}` });
}

async function publishLinkedInPost(input: {
  accessToken: string;
  author: string;
  text: string;
  fetchImpl?: typeof fetch;
}): Promise<LinkedInPostResult> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const body = {
    author: input.author,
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
    let response: Response;
    try {
      response = await fetchImpl('https://api.linkedin.com/rest/posts', {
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
    } catch (error) {
      // The vault's fetch says itself whether a post may have gone out.
      if (error instanceof PlatformHttpError || error instanceof PublishUnconfirmedError) {
        throw error;
      }
      // A request that timed out was already sent, so LinkedIn may have published it.
      if (signal.aborted) {
        throw new PublishUnconfirmedError(
          'PUBLISH_UNCONFIRMED',
          'LinkedIn did not answer in time, so the post may already be live. Check the LinkedIn feed before scheduling it again.'
        );
      }
      throw error;
    }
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
      throw new PublishUnconfirmedError(
        'PUBLISH_UNCONFIRMED',
        'LinkedIn accepted the post but returned no post id. Check the LinkedIn feed before scheduling it again.'
      );
    }
    return { id, url: `https://www.linkedin.com/feed/update/${id}` };
  });
}
