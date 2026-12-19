/** @jest-environment node */
import {
  getMediaStorageConfig,
  usesManagedIdentity,
  type IdentityMediaStorageConfig,
} from '@/lib/media/config';
import { clearStorageTokenCache, getStorageAccessToken } from '@/lib/media/identity';
import { isServableBlobName, serveMedia } from '@/lib/media/serve';
import { AZURE_STORAGE_API_VERSION, uploadMedia } from '@/lib/media/upload';

const ENV_KEYS = [
  'MEDIA_STORAGE_CONTAINER_URL',
  'MEDIA_MANAGED_IDENTITY_CLIENT_ID',
  'MEDIA_PUBLIC_BASE_URL',
  'AZURE_MEDIA_CONTAINER_SAS_URL',
  'IDENTITY_ENDPOINT',
  'IDENTITY_HEADER',
] as const;
const saved: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

const BLOB = '0123456789abcdef/2027/01/0123456789abcdef01234567.mp4';

function identityConfig(): IdentityMediaStorageConfig {
  return {
    containerUrl: new URL('https://celprodomnipostmedia.blob.core.windows.net/media'),
    managedIdentityClientId: 'client-1',
    publicBaseUrl: new URL('https://omnipost.example.com/media'),
  };
}

function streamOf(text: string): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes.slice(0, 4));
      controller.enqueue(bytes.slice(4));
      controller.close();
    },
  });
}

async function readStream(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    text += decoder.decode(value, { stream: true });
  }
}

function jpeg(): Buffer<ArrayBuffer> {
  const bytes = Buffer.alloc(64);
  bytes.set([0xff, 0xd8, 0xff, 0xe0]);
  return bytes;
}

beforeEach(() => {
  for (const key of ENV_KEYS) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
  clearStorageTokenCache();
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe('media storage configuration', () => {
  it('uses the app identity when a container address and public base are set', () => {
    process.env.MEDIA_STORAGE_CONTAINER_URL = 'https://acct.blob.core.windows.net/media';
    process.env.MEDIA_MANAGED_IDENTITY_CLIENT_ID = 'client-1';
    process.env.MEDIA_PUBLIC_BASE_URL = 'https://omnipost.example.com/media';
    process.env.AZURE_MEDIA_CONTAINER_SAS_URL =
      'https://acct.blob.core.windows.net/media?sv=1&sig=abc';
    const config = getMediaStorageConfig();
    expect(config && usesManagedIdentity(config)).toBe(true);
  });

  it('refuses a container address that carries a query', () => {
    process.env.MEDIA_STORAGE_CONTAINER_URL = 'https://acct.blob.core.windows.net/media?sig=abc';
    process.env.MEDIA_PUBLIC_BASE_URL = 'https://omnipost.example.com/media';
    expect(getMediaStorageConfig()).toBeNull();
  });
});

describe('storage access token', () => {
  it('asks the managed identity endpoint for a storage token and caches it', async () => {
    process.env.IDENTITY_ENDPOINT = 'http://127.0.0.1:41000/msi/token';
    process.env.IDENTITY_HEADER = 'header-value';
    const fetchImpl = jest.fn(
      async () =>
        new Response(JSON.stringify({ access_token: 'token-1', expires_in: 3600 }), {
          status: 200,
        })
    );

    expect(await getStorageAccessToken('client-1', { fetchImpl })).toBe('token-1');
    expect(await getStorageAccessToken('client-1', { fetchImpl })).toBe('token-1');
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const parsed = new URL(url);
    expect(parsed.searchParams.get('resource')).toBe('https://storage.azure.com/');
    expect(parsed.searchParams.get('client_id')).toBe('client-1');
    expect((init.headers as Record<string, string>)['X-IDENTITY-HEADER']).toBe('header-value');
  });

  it('fails without a managed identity endpoint', async () => {
    await expect(getStorageAccessToken('client-1')).rejects.toThrow('No managed identity');
  });
});

describe('upload with the app identity', () => {
  it('signs the Put Blob request with a bearer token and no SAS', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const result = await uploadMedia('user-1', jpeg(), 'image/jpeg', {
      config: identityConfig(),
      getAccessToken: async () => 'token-1',
      fetchImpl: async (url, init) => {
        calls.push({ url, init });
        return new Response(null, { status: 201 });
      },
    });

    expect(calls).toHaveLength(1);
    const url = new URL(calls[0].url);
    expect(url.origin).toBe('https://celprodomnipostmedia.blob.core.windows.net');
    expect(url.search).toBe('');
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer token-1');
    expect(result.url).toMatch(
      /^https:\/\/omnipost\.example\.com\/media\/[0-9a-f]{16}\/\d{4}\/\d{2}\/[0-9a-f]{24}\.jpg$/
    );
  });

  it('reports storage as unavailable when no token can be had', async () => {
    const fetchImpl = jest.fn();
    await expect(
      uploadMedia('user-1', jpeg(), 'image/jpeg', {
        config: identityConfig(),
        getAccessToken: async () => {
          throw new Error('no identity');
        },
        fetchImpl,
      })
    ).rejects.toMatchObject({ code: 'MEDIA_STORAGE_UNAVAILABLE', status: 502 });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('serving media', () => {
  it('only serves names in the shape uploads use', () => {
    expect(isServableBlobName(BLOB)).toBe(true);
    expect(isServableBlobName('../secret.txt')).toBe(false);
    expect(isServableBlobName('0123456789abcdef/2027/01/notes.txt')).toBe(false);
  });

  it('streams the blob with its identity and passes a range through', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const response = await serveMedia(
      new Request(`https://omnipost.example.com/media/${BLOB}`, {
        headers: { Range: 'bytes=0-9' },
      }),
      BLOB.split('/'),
      {
        config: identityConfig(),
        getAccessToken: async () => 'token-1',
        fetchImpl: async (url, init) => {
          calls.push({ url, init });
          // A real web stream, so the test checks that the bytes are streamed
          // through and not buffered or replaced. (jest.setup.js swaps the global
          // Response for a stub, but ReadableStream is Node's own.)
          return new Response(streamOf('0123456789'), {
            status: 206,
            headers: {
              'Content-Type': 'video/mp4',
              'Content-Range': 'bytes 0-9/100',
              'Accept-Ranges': 'bytes',
              'x-ms-request-id': 'internal',
            },
          });
        },
      }
    );

    expect(response.status).toBe(206);
    expect(response.body).toBeInstanceOf(ReadableStream);
    expect(await readStream(response.body as ReadableStream<Uint8Array>)).toBe('0123456789');
    expect(response.headers.get('content-type')).toBe('video/mp4');
    expect(response.headers.get('content-range')).toBe('bytes 0-9/100');
    expect(response.headers.get('x-ms-request-id')).toBeNull();
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer token-1');
    expect(headers['x-ms-version']).toBe(AZURE_STORAGE_API_VERSION);
    expect(headers.range).toBe('bytes=0-9');
    expect(calls[0].url).toBe(`https://celprodomnipostmedia.blob.core.windows.net/media/${BLOB}`);
  });

  it('answers HEAD without a body', async () => {
    const response = await serveMedia(
      new Request(`https://omnipost.example.com/media/${BLOB}`, { method: 'HEAD' }),
      BLOB.split('/'),
      {
        config: identityConfig(),
        getAccessToken: async () => 'token-1',
        fetchImpl: async () =>
          new Response(null, { status: 200, headers: { 'Content-Length': '100' } }),
      }
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-length')).toBe('100');
    expect(response.body).toBeNull();
  });

  it('returns 404 for unknown names and when storage is not set up', async () => {
    const fetchImpl = jest.fn();
    const request = new Request('https://omnipost.example.com/media/x');
    expect(
      (await serveMedia(request, ['..', 'x'], { config: identityConfig(), fetchImpl })).status
    ).toBe(404);
    expect((await serveMedia(request, BLOB.split('/'), { config: null, fetchImpl })).status).toBe(
      404
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('cancels an error body from storage so its connection is released', async () => {
    const cancel = jest.fn(async () => undefined);
    const response = await serveMedia(
      new Request(`https://omnipost.example.com/media/${BLOB}`),
      BLOB.split('/'),
      {
        config: identityConfig(),
        getAccessToken: async () => 'token-1',
        fetchImpl: async () =>
          ({
            status: 404,
            headers: { get: () => null },
            body: { cancel },
          }) as unknown as Response,
      }
    );
    expect(response.status).toBe(404);
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('returns 503 when the app cannot sign in to storage', async () => {
    const response = await serveMedia(
      new Request(`https://omnipost.example.com/media/${BLOB}`),
      BLOB.split('/'),
      {
        config: identityConfig(),
        getAccessToken: async () => {
          throw new Error('no identity');
        },
      }
    );
    expect(response.status).toBe(503);
  });
});
