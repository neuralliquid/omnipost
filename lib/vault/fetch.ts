/**
 * A `fetch` for the publishing code that runs each platform request through
 * phoenix-vault. It turns the request into the vault's named operation and
 * hands back the platform's own status, headers and body, so the publishing
 * logic is the same whether OmniPost or the vault holds the token.
 */
import { PlatformHttpError, PublishUnconfirmedError } from '@/lib/scheduler/errors';
import {
  callVaultConnection,
  type VaultCall,
  type VaultCallResult,
  VaultRequestError,
  VaultUnreachableError,
} from './client';
import { PersonSignInRequiredError } from './person-session';

export interface VaultRoute {
  userId: string;
  connectionId: string;
  /** For Facebook and Instagram: the vault's id of the Page or account to post to. */
  targetId?: string;
  targetKind?: 'facebook_page' | 'instagram_account';
  /** The platform's name in messages. */
  label: string;
  /** Runs when the vault can no longer use the connection, so Settings can offer Reconnect. */
  onConnectionEnded?: () => Promise<unknown>;
}

/** The vault's codes for a connection that works again only after a reconnect. */
const ENDED_CODES = new Set(['connection_not_active', 'needs_reauth', 'not_found']);

/** Operations that put something in front of people, so a lost answer must not be retried. */
const PUBLISHES = new Set([
  'linkedin.posts.create',
  'x.tweets.create',
  'meta.page.feed.create',
  'meta.page.photos.create',
  'meta.page.videos.create',
  'meta.ig.media_publish.create',
  'tiktok.video.init',
  'tiktok.content.init',
]);

const FIXED_OPERATIONS: Record<string, string> = {
  'POST api.linkedin.com/rest/posts': 'linkedin.posts.create',
  'POST api.x.com/2/tweets': 'x.tweets.create',
  'POST open.tiktokapis.com/v2/post/publish/creator_info/query/': 'tiktok.creator_info.query',
  'POST open.tiktokapis.com/v2/post/publish/video/init/': 'tiktok.video.init',
  'POST open.tiktokapis.com/v2/post/publish/content/init/': 'tiktok.content.init',
  'POST open.tiktokapis.com/v2/post/publish/status/fetch/': 'tiktok.status.fetch',
};

const META_CREATES: Record<string, string> = {
  feed: 'meta.page.feed.create',
  photos: 'meta.page.photos.create',
  videos: 'meta.page.videos.create',
  media: 'meta.ig.media.create',
  media_publish: 'meta.ig.media_publish.create',
};

function unsupported(): Error {
  return new Error('phoenix-vault has no operation for this platform request');
}

function metaCall(method: string, url: URL, route: VaultRoute): VaultCall {
  if (!route.targetId) throw unsupported();
  const [, version, object, edge, ...rest] = url.pathname.split('/');
  if (!version || !object || rest.length > 0) throw unsupported();
  if (method === 'GET' && !edge) {
    const fields = url.searchParams.get('fields');
    return {
      operation:
        route.targetKind === 'instagram_account' ? 'meta.ig.object.get' : 'meta.page.object.get',
      targetId: route.targetId,
      params: { object: decodeURIComponent(object) },
      ...(fields ? { query: { fields } } : {}),
    };
  }
  if (method !== 'POST' || !edge || !Object.hasOwn(META_CREATES, edge)) throw unsupported();
  return { operation: META_CREATES[edge], targetId: route.targetId };
}

function requestBody(body: RequestInit['body']): Record<string, unknown> | undefined {
  if (body === undefined || body === null) return undefined;
  if (body instanceof URLSearchParams) return Object.fromEntries(body);
  if (typeof body === 'string') return JSON.parse(body) as Record<string, unknown>;
  throw unsupported();
}

/** Maps a platform request to the vault operation that makes it. */
export function vaultCallFor(
  method: string,
  url: URL,
  body: RequestInit['body'],
  route: VaultRoute
): VaultCall {
  const key = `${method} ${url.host}${url.pathname}`;
  const call: VaultCall =
    url.host === 'graph.facebook.com'
      ? metaCall(method, url, route)
      : Object.hasOwn(FIXED_OPERATIONS, key)
        ? { operation: FIXED_OPERATIONS[key] }
        : (() => {
            throw unsupported();
          })();
  const fields = requestBody(body);
  return fields && Object.keys(fields).length > 0 ? { ...call, body: fields } : call;
}

function unconfirmedPublish(label: string): PublishUnconfirmedError {
  return new PublishUnconfirmedError(
    'PUBLISH_UNCONFIRMED',
    `${label} may already have the post, but OmniPost could not confirm it. Check the account before scheduling it again.`
  );
}

function failure(error: unknown, call: VaultCall, label: string): unknown {
  const unconfirmed = unconfirmedPublish(label);
  const publishes = PUBLISHES.has(call.operation);

  if (error instanceof PersonSignInRequiredError) {
    return new PlatformHttpError(label, 401, error.message);
  }
  if (error instanceof VaultUnreachableError) {
    return publishes && error.mayHaveArrived
      ? unconfirmed
      : new PlatformHttpError(label, 503, 'phoenix-vault could not be reached');
  }
  if (!(error instanceof VaultRequestError)) {
    // Only the sign-ins made before the vault is called fail in other ways.
    console.warn(`[Vault] A ${label} call could not be prepared`, {
      error: error instanceof Error ? error.message : 'Unknown error',
    });
    return new PlatformHttpError(label, 503, 'phoenix-vault could not be called just now');
  }

  if (ENDED_CODES.has(error.code)) {
    return new PlatformHttpError(label, 401, `Reconnect ${label} in Settings`);
  }
  if (error.code === 'person_not_verified') {
    return new PlatformHttpError(label, 401, new PersonSignInRequiredError().message);
  }
  // 500 and 502 can follow a platform call; 503 is the vault refusing before one.
  if (publishes && (error.status === 500 || error.status === 502 || error.status === 504)) {
    return unconfirmed;
  }
  return new PlatformHttpError(label, error.status, `phoenix-vault: ${error.code}`);
}

async function reportEnded(route: VaultRoute): Promise<void> {
  try {
    await route.onConnectionEnded?.();
  } catch (error) {
    console.warn(`[Vault] Could not mark the ended ${route.label} connection`, {
      error: error instanceof Error ? error.message : 'Unknown error',
    });
  }
}

function toResponse(result: VaultCallResult): Response {
  const empty = result.status === 204 || result.body === null || result.body === undefined;
  return new Response(empty ? null : JSON.stringify(result.body), {
    status: result.status,
    headers: { 'Content-Type': 'application/json', ...result.headers },
  });
}

export function createVaultFetch(
  route: VaultRoute,
  callVault: typeof callVaultConnection = callVaultConnection
): typeof fetch {
  // The caller's abort signal is left out on purpose. It is set for a direct
  // platform call; the vault has its own limits, and giving up early on a post
  // that did go out would lose the answer.
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    const call = vaultCallFor((init?.method ?? 'GET').toUpperCase(), url, init?.body, route);
    let result: VaultCallResult;
    try {
      result = await callVault(route.userId, route.connectionId, call);
    } catch (error) {
      if (error instanceof VaultRequestError && ENDED_CODES.has(error.code)) {
        await reportEnded(route);
      }
      throw failure(error, call, route.label);
    }
    // The platform refused the token, which ends the connection at the vault too.
    if (result.status === 401) await reportEnded(route);
    try {
      return toResponse(result);
    } catch {
      // The platform has answered by now, so a post may be out: never retry it.
      if (PUBLISHES.has(call.operation)) throw unconfirmedPublish(route.label);
      throw new PlatformHttpError(route.label, 502, 'phoenix-vault gave an unreadable answer');
    }
  };
}
