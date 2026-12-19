/** @jest-environment node */
import {
  AZURE_STORAGE_API_VERSION,
  MEDIA_CACHE_CONTROL,
  MediaUploadError,
  buildBlobName,
  buildBlobUploadUrl,
  buildPublicMediaUrl,
  hashUserId,
  redactSas,
  uploadMedia,
  uploadMediaFile,
  validateMedia,
} from '@/lib/media/upload';
import { getMediaStorageConfig, type SasMediaStorageConfig } from '@/lib/media/config';

const MB = 1024 * 1024;
const USER_ID = 'user-test-0001';
const SIGNATURE = 'c2lnbmF0dXJlLXRlc3QtdmFsdWU%3D';
const SAS_QUERY = `sv=2023-11-03&sr=c&sp=c&se=2027-01-01T00%3A00%3A00Z&spr=https&sig=${SIGNATURE}`;

function makeConfig(): SasMediaStorageConfig {
  return {
    containerSasUrl: new URL(`https://examplestore.blob.core.windows.net/media?${SAS_QUERY}`),
    publicBaseUrl: new URL('https://cdn.example.com/media/'),
  };
}

function jpeg(size = 64): Buffer<ArrayBuffer> {
  const bytes = Buffer.alloc(size);
  bytes.set([0xff, 0xd8, 0xff, 0xe0]);
  return bytes;
}

function png(size = 64): Buffer<ArrayBuffer> {
  const bytes = Buffer.alloc(size);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return bytes;
}

function webp(size = 64): Buffer<ArrayBuffer> {
  const bytes = Buffer.alloc(size);
  bytes.write('RIFF', 0, 'ascii');
  bytes.writeUInt32LE(size - 8, 4);
  bytes.write('WEBP', 8, 'ascii');
  return bytes;
}

function isoMedia(brand: string, size = 64): Buffer<ArrayBuffer> {
  const bytes = Buffer.alloc(size);
  bytes.writeUInt32BE(24, 0);
  bytes.write('ftyp', 4, 'ascii');
  bytes.write(brand, 8, 'ascii');
  return bytes;
}

interface RecordedCall {
  url: string;
  init: RequestInit;
}

function fakeResponse(status: number, body = '', headers: Record<string, string> = {}): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
    text: async () => body,
  } as unknown as Response;
}

function recordingFetch(response: Response | Error) {
  const calls: RecordedCall[] = [];
  const fetchImpl = async (url: string, init: RequestInit): Promise<Response> => {
    calls.push({ url, init });
    if (response instanceof Error) throw response;
    return response;
  };
  return { calls, fetchImpl };
}

async function captureError(promise: Promise<unknown>): Promise<MediaUploadError> {
  try {
    await promise;
  } catch (error: unknown) {
    if (error instanceof MediaUploadError) return error;
    throw error;
  }
  throw new Error('Expected a MediaUploadError');
}

function captureSyncError(fn: () => unknown): MediaUploadError {
  try {
    fn();
  } catch (error: unknown) {
    if (error instanceof MediaUploadError) return error;
    throw error;
  }
  throw new Error('Expected a MediaUploadError');
}

describe('validateMedia', () => {
  it.each([
    ['image/jpeg', jpeg(), 'image', 'jpg'],
    ['image/png', png(), 'image', 'png'],
    ['image/webp', webp(), 'image', 'webp'],
    ['video/mp4', isoMedia('isom'), 'video', 'mp4'],
    ['video/quicktime', isoMedia('qt  '), 'video', 'mov'],
  ])('accepts %s whose bytes match', (type, bytes, kind, ext) => {
    expect(validateMedia(bytes, type)).toEqual({
      contentType: type,
      kind,
      ext,
      size: bytes.length,
    });
  });

  it('normalises case and parameters on the declared type', () => {
    expect(validateMedia(png(), 'IMAGE/PNG; charset=binary').contentType).toBe('image/png');
  });

  it.each([
    ['image/jpeg', png()],
    ['image/png', jpeg()],
    ['image/webp', Buffer.from('RIFF\0\0\0\0WAVEfmt ', 'ascii')],
    ['video/mp4', jpeg()],
    ['image/jpeg', isoMedia('isom')],
    ['image/png', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')],
  ])('rejects %s when the bytes are something else', (type, bytes) => {
    const error = captureSyncError(() => validateMedia(bytes, type));
    expect(error.code).toBe('MEDIA_TYPE_MISMATCH');
    expect(error.status).toBe(415);
  });

  it.each(['image/gif', 'image/svg+xml', 'text/html', 'application/octet-stream', ''])(
    'rejects the type %p',
    type => {
      const error = captureSyncError(() => validateMedia(jpeg(), type));
      expect(error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
      expect(error.status).toBe(415);
    }
  );

  it('rejects an empty file', () => {
    const error = captureSyncError(() => validateMedia(Buffer.alloc(0), 'image/png'));
    expect(error.code).toBe('FILE_EMPTY');
    expect(error.status).toBe(400);
  });

  it('allows images up to 8 MB and rejects larger ones', () => {
    expect(validateMedia(jpeg(8 * MB), 'image/jpeg').size).toBe(8 * MB);
    const error = captureSyncError(() => validateMedia(jpeg(8 * MB + 1), 'image/jpeg'));
    expect(error.code).toBe('FILE_TOO_LARGE');
    expect(error.status).toBe(413);
  });

  it('applies the video limit of 250 MB', () => {
    expect(validateMedia(isoMedia('isom', 9 * MB), 'video/mp4').kind).toBe('video');
  });

  it('checks the size before reading a file (250 MB video limit)', async () => {
    const huge = { type: 'video/mp4', size: 250 * MB + 1, arrayBuffer: jest.fn() };
    const { fetchImpl, calls } = recordingFetch(fakeResponse(201));
    const error = await captureError(
      uploadMediaFile(USER_ID, huge as unknown as Blob, { config: makeConfig(), fetchImpl })
    );
    expect(error.code).toBe('FILE_TOO_LARGE');
    expect(huge.arrayBuffer).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });
});

describe('blob naming', () => {
  it('uses a 16 hex sha256 prefix of the user id, the UTC year and month and 24 random hex', () => {
    const name = buildBlobName(USER_ID, 'jpg', new Date(Date.UTC(2026, 2, 5)));
    expect(name).toMatch(/^[0-9a-f]{16}\/2026\/03\/[0-9a-f]{24}\.jpg$/);
    expect(name.startsWith(`${hashUserId(USER_ID)}/`)).toBe(true);
    expect(name).not.toContain(USER_ID);
  });

  it('hashes deterministically and differently per user', () => {
    expect(hashUserId(USER_ID)).toBe(hashUserId(USER_ID));
    expect(hashUserId(USER_ID)).not.toBe(hashUserId('user-test-0002'));
    expect(hashUserId(USER_ID)).toHaveLength(16);
  });

  it('gives each upload a new random name', () => {
    expect(buildBlobName(USER_ID, 'png')).not.toBe(buildBlobName(USER_ID, 'png'));
  });
});

describe('URL composition', () => {
  it('appends the blob name to the container path and keeps the SAS query', () => {
    const url = buildBlobUploadUrl(makeConfig().containerSasUrl, 'abc/2026/01/def.png');
    expect(url).toBe(
      `https://examplestore.blob.core.windows.net/media/abc/2026/01/def.png?${SAS_QUERY}`
    );
  });

  it('builds the public URL from the base without any query', () => {
    expect(buildPublicMediaUrl(makeConfig().publicBaseUrl, 'abc/2026/01/def.png')).toBe(
      'https://cdn.example.com/media/abc/2026/01/def.png'
    );
    expect(
      buildPublicMediaUrl(new URL('https://cdn.example.com/media?x=1'), 'abc/2026/01/def.png')
    ).toBe('https://cdn.example.com/media/abc/2026/01/def.png');
  });
});

describe('uploadMedia', () => {
  const now = new Date(Date.UTC(2026, 10, 30));

  it('sends one Put Blob with the required headers and returns the public URL', async () => {
    const { fetchImpl, calls } = recordingFetch(fakeResponse(201));
    const bytes = png(128);
    const result = await uploadMedia(USER_ID, bytes, 'image/png', {
      config: makeConfig(),
      fetchImpl,
      now,
    });

    expect(calls).toHaveLength(1);
    const [{ url, init }] = calls;
    const expectedPrefix = `https://examplestore.blob.core.windows.net/media/${hashUserId(USER_ID)}/2026/11/`;
    expect(url.startsWith(expectedPrefix)).toBe(true);
    expect(url.endsWith(`.png?${SAS_QUERY}`)).toBe(true);
    expect(url).not.toContain(USER_ID);

    expect(init.method).toBe('PUT');
    expect(init.body).toBe(bytes);
    const headers = init.headers as Record<string, string>;
    expect(headers['x-ms-blob-type']).toBe('BlockBlob');
    expect(headers['x-ms-version']).toBe(AZURE_STORAGE_API_VERSION);
    expect(AZURE_STORAGE_API_VERSION).toBe('2023-11-03');
    expect(headers['Content-Type']).toBe('image/png');
    expect(headers['Cache-Control']).toBe(MEDIA_CACHE_CONTROL);
    expect(MEDIA_CACHE_CONTROL).toBe('public, max-age=31536000, immutable');

    const blobPath = new URL(url).pathname.replace(/^\/media\//, '');
    expect(result).toEqual({
      url: `https://cdn.example.com/media/${blobPath}`,
      contentType: 'image/png',
      size: 128,
      kind: 'image',
    });
    expect(JSON.stringify(result)).not.toContain('sig=');
  });

  it('labels a QuickTime upload as a .mov video', async () => {
    const { fetchImpl, calls } = recordingFetch(fakeResponse(201));
    const result = await uploadMedia(USER_ID, isoMedia('qt  '), 'video/quicktime', {
      config: makeConfig(),
      fetchImpl,
    });
    expect(result.kind).toBe('video');
    expect(result.url).toMatch(/\.mov$/);
    expect((calls[0].init.headers as Record<string, string>)['Content-Type']).toBe(
      'video/quicktime'
    );
  });

  it('does not call storage when validation fails', async () => {
    const { fetchImpl, calls } = recordingFetch(fakeResponse(201));
    const error = await captureError(
      uploadMedia(USER_ID, jpeg(), 'image/png', { config: makeConfig(), fetchImpl })
    );
    expect(error.code).toBe('MEDIA_TYPE_MISMATCH');
    expect(calls).toHaveLength(0);
  });

  describe('SAS secrecy', () => {
    let errorSpy: jest.SpyInstance;
    beforeEach(() => {
      errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    });
    afterEach(() => errorSpy.mockRestore());

    function loggedText(): string {
      return errorSpy.mock.calls.flat().map(String).join(' ');
    }

    it('keeps the SAS out of errors and logs when fetch throws with the URL', async () => {
      const config = makeConfig();
      const leaky = new TypeError('fetch failed', {
        cause: new Error(`connect ECONNREFUSED ${config.containerSasUrl.toString()}`),
      });
      const { fetchImpl } = recordingFetch(leaky);
      const error = await captureError(
        uploadMedia(USER_ID, jpeg(), 'image/jpeg', { config, fetchImpl })
      );
      expect(error.code).toBe('MEDIA_STORAGE_UNAVAILABLE');
      expect(error.status).toBe(502);
      for (const text of [error.message, JSON.stringify(error), loggedText()]) {
        expect(text).not.toContain(SIGNATURE);
        expect(text).not.toContain(decodeURIComponent(SIGNATURE));
        expect(text).not.toContain(SAS_QUERY);
      }
    });

    it('maps an Azure 403 to MEDIA_STORAGE_REJECTED without echoing the response', async () => {
      const body = `<?xml version="1.0"?><Error><Code>AuthenticationFailed</Code><Message>sig=${SIGNATURE}</Message></Error>`;
      const { fetchImpl } = recordingFetch(fakeResponse(403, body));
      const error = await captureError(
        uploadMedia(USER_ID, jpeg(), 'image/jpeg', { config: makeConfig(), fetchImpl })
      );
      expect(error.code).toBe('MEDIA_STORAGE_REJECTED');
      expect(error.status).toBe(502);
      expect(error.message).not.toContain(SIGNATURE);
      expect(loggedText()).toContain('AuthenticationFailed');
      expect(loggedText()).not.toContain(SIGNATURE);
    });

    it('maps other storage failures to MEDIA_STORAGE_UNAVAILABLE', async () => {
      const { fetchImpl } = recordingFetch(fakeResponse(500, ''));
      const error = await captureError(
        uploadMedia(USER_ID, jpeg(), 'image/jpeg', { config: makeConfig(), fetchImpl })
      );
      expect(error.code).toBe('MEDIA_STORAGE_UNAVAILABLE');
    });

    it('redactSas removes the query, decoded signature and any URL query', () => {
      const config = makeConfig();
      const text = `PUT ${config.containerSasUrl.toString()} sig=${decodeURIComponent(SIGNATURE)} ${SAS_QUERY}`;
      const redacted = redactSas(text, config.containerSasUrl);
      expect(redacted).not.toContain(SIGNATURE);
      expect(redacted).not.toContain(decodeURIComponent(SIGNATURE));
      expect(redacted).toContain('https://examplestore.blob.core.windows.net/media?');
    });
  });
});

describe('unconfigured storage', () => {
  const saved = {
    sas: process.env.AZURE_MEDIA_CONTAINER_SAS_URL,
    base: process.env.MEDIA_PUBLIC_BASE_URL,
  };

  beforeEach(() => {
    delete process.env.AZURE_MEDIA_CONTAINER_SAS_URL;
    delete process.env.MEDIA_PUBLIC_BASE_URL;
  });

  afterEach(() => {
    if (saved.sas === undefined) delete process.env.AZURE_MEDIA_CONTAINER_SAS_URL;
    else process.env.AZURE_MEDIA_CONTAINER_SAS_URL = saved.sas;
    if (saved.base === undefined) delete process.env.MEDIA_PUBLIC_BASE_URL;
    else process.env.MEDIA_PUBLIC_BASE_URL = saved.base;
  });

  it('fails with 503 MEDIA_STORAGE_UNCONFIGURED before calling storage', async () => {
    expect(getMediaStorageConfig()).toBeNull();
    const { fetchImpl, calls } = recordingFetch(fakeResponse(201));
    const error = await captureError(uploadMedia(USER_ID, jpeg(), 'image/jpeg', { fetchImpl }));
    expect(error.code).toBe('MEDIA_STORAGE_UNCONFIGURED');
    expect(error.status).toBe(503);
    expect(calls).toHaveLength(0);
  });

  it('treats an explicit null config as unconfigured', async () => {
    const error = await captureError(
      uploadMediaFile(USER_ID, new Blob([jpeg()], { type: 'image/jpeg' }), { config: null })
    );
    expect(error.code).toBe('MEDIA_STORAGE_UNCONFIGURED');
  });

  it('reads the configuration from the environment when set', async () => {
    process.env.AZURE_MEDIA_CONTAINER_SAS_URL = makeConfig().containerSasUrl.toString();
    process.env.MEDIA_PUBLIC_BASE_URL = 'https://cdn.example.com/media';
    const { fetchImpl, calls } = recordingFetch(fakeResponse(201));
    const result = await uploadMediaFile(USER_ID, new Blob([webp()], { type: 'image/webp' }), {
      fetchImpl,
    });
    expect(calls).toHaveLength(1);
    expect(result.url).toMatch(
      /^https:\/\/cdn\.example\.com\/media\/[0-9a-f]{16}\/\d{4}\/\d{2}\/[0-9a-f]{24}\.webp$/
    );
  });
});
