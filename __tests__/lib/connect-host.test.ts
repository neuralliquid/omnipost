import { describe, expect, test } from '@jest/globals';
import { connectRestartUrl } from '../../lib/platforms/connect-host';

const redirectUri = 'https://omnipost.celladoresystems.com/api/platforms/meta/callback';

/** jest.setup.js replaces Request, so the test builds the few fields the helper reads. */
function request(host: string, forwardedHost?: string): Request {
  const headers = new Map([['host', host]]);
  if (forwardedHost) headers.set('x-forwarded-host', forwardedHost);
  return {
    url: `https://${host}/api/platforms/meta/connect`,
    headers: { get: (name: string) => headers.get(name.toLowerCase()) ?? null },
  } as unknown as Request;
}

describe('connectRestartUrl', () => {
  test('lets a connect on the callback host go ahead', () => {
    expect(
      connectRestartUrl(request('omnipost.celladoresystems.com'), redirectUri, 'metaConnection')
    ).toBeNull();
  });

  test('uses the forwarded host behind the proxy', () => {
    expect(
      connectRestartUrl(
        request('cel-prod-omnipost-web.azurewebsites.net', 'OmniPost.CelladoreSystems.com'),
        redirectUri,
        'metaConnection'
      )
    ).toBeNull();
  });

  test('sends a connect from another host to Platform Connections on the callback host', () => {
    expect(
      connectRestartUrl(
        request('cel-prod-omnipost-web.azurewebsites.net'),
        redirectUri,
        'metaConnection'
      )
    ).toBe('https://omnipost.celladoresystems.com/settings/platforms?metaConnection=moved');
  });
});
