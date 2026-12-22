import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { PlatformHttpError, PublishUnconfirmedError } from '../../lib/scheduler/errors';

import {
  type VaultCall,
  type VaultCallResult,
  VaultRequestError,
  VaultUnreachableError,
} from '../../lib/vault/client';
import { createVaultFetch, type VaultRoute } from '../../lib/vault/fetch';
import { publishFacebookPagePost, publishInstagramMedia } from '../../lib/platforms/meta/publish';
import { publishLinkedInMemberPost } from '../../lib/platforms/linkedin/posts';
import { publishTikTokPost } from '../../lib/platforms/tiktok/publish';
import { VAULT_HELD_ACCOUNT, VAULT_HELD_TOKEN } from '../../lib/vault/held-token';

const mockCall =
  jest.fn<(userId: string, connectionId: string, call: VaultCall) => Promise<VaultCallResult>>();
const PAGE_TARGET = '11111111-1111-4111-8111-111111111111';
const route = (extra: Partial<VaultRoute> = {}): VaultRoute => ({
  userId: 'user-1',
  connectionId: 'connection-1',
  label: 'X',
  ...extra,
});
const answer = (body: unknown, status = 200, headers: Record<string, string> = {}) => ({
  status,
  body,
  headers,
});
const metaAccount = { accessToken: VAULT_HELD_TOKEN, accountId: VAULT_HELD_ACCOUNT };

function vaultFetch(target: VaultRoute): typeof fetch {
  return createVaultFetch(target, mockCall);
}

function tweet(fetchImpl: typeof fetch) {
  return fetchImpl('https://api.x.com/2/tweets', {
    method: 'POST',
    headers: { Authorization: `Bearer ${VAULT_HELD_TOKEN}` },
    body: JSON.stringify({ text: 'hello' }),
  });
}

describe('publishing through phoenix-vault', () => {
  beforeEach(() => {
    mockCall.mockReset();
  });

  test('an X post becomes the named operation and keeps the platform answer', async () => {
    mockCall.mockResolvedValueOnce(answer({ data: { id: '42' } }, 201));

    const response = await tweet(vaultFetch(route()));

    expect(mockCall).toHaveBeenCalledWith('user-1', 'connection-1', {
      operation: 'x.tweets.create',
      body: { text: 'hello' },
    });
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ data: { id: '42' } });
  });

  test('a Facebook text post goes to the chosen Page without an app secret proof', async () => {
    mockCall.mockResolvedValueOnce(answer({ id: '100_200' }));

    const post = await publishFacebookPagePost(
      metaAccount,
      { text: 'Hello Page' },
      {
        fetchImpl: vaultFetch(
          route({ label: 'Facebook', targetId: PAGE_TARGET, targetKind: 'facebook_page' })
        ),
      }
    );

    expect(mockCall.mock.calls[0][2]).toEqual({
      operation: 'meta.page.feed.create',
      targetId: PAGE_TARGET,
      body: { message: 'Hello Page' },
    });
    expect(post.url).toBe('https://www.facebook.com/100/posts/200');
  });

  test('an Instagram photo creates, checks, publishes and reads its link', async () => {
    mockCall
      .mockResolvedValueOnce(answer({ id: 'container' }))
      .mockResolvedValueOnce(answer({ status_code: 'FINISHED' }))
      .mockResolvedValueOnce(answer({ id: 'media' }))
      .mockResolvedValueOnce(answer({ permalink: 'https://www.instagram.com/p/abc/' }));

    const post = await publishInstagramMedia(
      metaAccount,
      { text: 'Photo', mediaUrls: ['https://omnipost.example/media/a.jpg'] },
      {
        fetchImpl: vaultFetch(
          route({ label: 'Instagram', targetId: PAGE_TARGET, targetKind: 'instagram_account' })
        ),
      }
    );

    expect(mockCall.mock.calls.map(([, , call]) => call.operation)).toEqual([
      'meta.ig.media.create',
      'meta.ig.object.get',
      'meta.ig.media_publish.create',
      'meta.ig.object.get',
    ]);
    expect(mockCall.mock.calls[1][2]).toMatchObject({
      params: { object: 'container' },
      query: { fields: 'status_code,status' },
    });
    expect(post.url).toBe('https://www.instagram.com/p/abc/');
  });

  test('a LinkedIn post reads its id from the passed-on header', async () => {
    mockCall.mockResolvedValueOnce(answer(null, 201, { 'x-restli-id': 'urn:li:share:9' }));

    const post = await publishLinkedInMemberPost({
      accessToken: VAULT_HELD_TOKEN,
      memberId: VAULT_HELD_ACCOUNT,
      text: 'Hello',
      fetchImpl: vaultFetch(route({ label: 'LinkedIn' })),
    });

    expect(mockCall.mock.calls[0][2].operation).toBe('linkedin.posts.create');
    expect(post.id).toBe('urn:li:share:9');
  });

  test('a TikTok photo keeps the exact 64-bit post id', async () => {
    const ok = { code: 'ok' };
    mockCall
      .mockResolvedValueOnce(
        answer({
          data: { creator_username: 'creator', privacy_level_options: ['PUBLIC_TO_EVERYONE'] },
          error: ok,
        })
      )
      .mockResolvedValueOnce(answer({ data: { publish_id: 'publish-1' }, error: ok }))
      .mockResolvedValueOnce(
        answer({
          data: {
            status: 'PUBLISH_COMPLETE',
            publicaly_available_post_id: ['7720850469490051092'],
          },
          error: ok,
        })
      );

    const outcome = await publishTikTokPost(
      VAULT_HELD_TOKEN,
      { text: 'Photo', mediaUrls: ['https://omnipost.example/media/a.jpg'] },
      {
        audited: true,
        fetch: vaultFetch(route({ label: 'TikTok' })),
        sleep: async () => undefined,
      }
    );

    expect(outcome.publicPostId).toBe('7720850469490051092');
    expect(mockCall.mock.calls.map(([, , call]) => call.operation)).toEqual([
      'tiktok.creator_info.query',
      'tiktok.content.init',
      'tiktok.status.fetch',
    ]);
  });

  test.each([
    ['a lost answer', new VaultUnreachableError(true)],
    ['a platform timeout', new VaultRequestError(502, 'provider_unreachable')],
    ['an error inside the vault', new VaultRequestError(500, 'internal_error')],
  ])('%s after a post was sent is never retried', async (_name, error) => {
    mockCall.mockRejectedValueOnce(error);
    await expect(tweet(vaultFetch(route()))).rejects.toBeInstanceOf(PublishUnconfirmedError);
  });

  test('a vault that was never reached can be tried again', async () => {
    mockCall.mockRejectedValueOnce(new VaultUnreachableError(false));
    await expect(tweet(vaultFetch(route()))).rejects.toMatchObject({
      response: { status: 503 },
    });
  });

  test('a connection that needs a new login asks for a reconnect', async () => {
    mockCall.mockRejectedValueOnce(new VaultRequestError(409, 'connection_not_active'));
    const failure = tweet(vaultFetch(route()));
    await expect(failure).rejects.toBeInstanceOf(PlatformHttpError);
    await expect(failure).rejects.toMatchObject({ response: { status: 401 } });
  });

  test.each([
    ['the vault ended the connection', new VaultRequestError(409, 'needs_reauth'), 1],
    ['the vault no longer has it', new VaultRequestError(404, 'not_found'), 1],
    ['only the person has to sign in', new VaultRequestError(401, 'person_not_verified'), 0],
    ['the vault is unreachable', new VaultUnreachableError(false), 0],
  ])('marks the connection ended only when it is: %s', async (_name, error, times) => {
    const ended = jest.fn<() => Promise<unknown>>().mockResolvedValue(undefined);
    mockCall.mockRejectedValueOnce(error);
    await expect(tweet(vaultFetch(route({ onConnectionEnded: ended })))).rejects.toBeInstanceOf(
      PlatformHttpError
    );
    expect(ended).toHaveBeenCalledTimes(times);
  });

  test('a sign-in problem before the vault is called can be retried, even after the timer ends', async () => {
    jest.useFakeTimers();
    let signal: AbortSignal | null | undefined;
    const throughVault = vaultFetch(route({ label: 'LinkedIn' }));
    try {
      mockCall.mockImplementationOnce(async () => {
        jest.advanceTimersByTime(10 * 60_000);
        throw new Error('The Identity sign-in is still being renewed');
      });
      await expect(
        publishLinkedInMemberPost({
          accessToken: VAULT_HELD_TOKEN,
          memberId: VAULT_HELD_ACCOUNT,
          text: 'Hello',
          fetchImpl: (input, init) => {
            signal = init?.signal;
            return throughVault(input, init);
          },
        })
      ).rejects.toMatchObject({ name: 'PlatformHttpError', response: { status: 503 } });
      expect(signal?.aborted).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });

  // JSON cannot hold a BigInt, so this answer always fails to convert.
  test('an unreadable answer after a post was sent is never retried', async () => {
    mockCall.mockResolvedValueOnce(answer({ id: BigInt(1) }, 201));
    await expect(tweet(vaultFetch(route()))).rejects.toBeInstanceOf(PublishUnconfirmedError);
  });

  test('an unreadable answer to a read can be tried again', async () => {
    mockCall.mockResolvedValueOnce(answer({ id: BigInt(1) }));
    await expect(
      vaultFetch(route({ targetId: PAGE_TARGET, targetKind: 'facebook_page' }))(
        'https://graph.facebook.com/v24.0/123'
      )
    ).rejects.toMatchObject({ name: 'PlatformHttpError', response: { status: 502 } });
  });

  test('a token the platform refused marks the connection ended and keeps the answer', async () => {
    const ended = jest.fn<() => Promise<unknown>>().mockRejectedValue(new Error('database down'));
    mockCall.mockResolvedValueOnce(answer({ title: 'Unauthorized' }, 401));
    const response = await tweet(vaultFetch(route({ onConnectionEnded: ended })));
    expect(response.status).toBe(401);
    expect(ended).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['GET', 'https://api.x.com/2/tweets'],
    ['POST', 'https://api.x.com/2/dm_conversations'],
    ['DELETE', 'https://graph.facebook.com/v24.0/123'],
    ['POST', 'https://evil.example/2/tweets'],
  ])('%s %s has no operation and is never sent', async (method, url) => {
    await expect(vaultFetch(route({ targetId: PAGE_TARGET }))(url, { method })).rejects.toThrow(
      'no operation'
    );
    expect(mockCall).not.toHaveBeenCalled();
  });
});
