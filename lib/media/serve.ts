/**
 * Serves uploaded media from a private container under OmniPost's own address.
 *
 * Platforms (Instagram, Facebook, TikTok) fetch a post's images and videos by URL.
 * With managed identity storage the container is private, so OmniPost reads the
 * blob with its identity and streams it back. Only names in the shape uploads use
 * are served, so nothing else in the container can be read through this route.
 */

import { getIdentityMediaStorageConfig, type IdentityMediaStorageConfig } from './config';
import { getStorageAccessToken } from './identity';
import { AZURE_STORAGE_API_VERSION, buildBlobUploadUrl, MEDIA_CACHE_CONTROL } from './upload';

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** `${16 hex}/${yyyy}/${mm}/${24 hex}.${ext}`, as buildBlobName writes it. */
const BLOB_NAME = /^[0-9a-f]{16}\/\d{4}\/\d{2}\/[0-9a-f]{24}\.(?:jpg|png|webp|mp4|mov)$/;

const FORWARDED_REQUEST_HEADERS = ['range', 'if-none-match', 'if-modified-since'] as const;
const FORWARDED_RESPONSE_HEADERS = [
  'content-type',
  'content-length',
  'content-range',
  'accept-ranges',
  'etag',
  'last-modified',
] as const;

async function discardBody(response: Response): Promise<void> {
  const body = response.body as ReadableStream<Uint8Array> | null | undefined;
  if (body && typeof body.cancel === 'function') {
    await body.cancel().catch(() => undefined);
  }
}

export function isServableBlobName(name: string): boolean {
  return BLOB_NAME.test(name);
}

export interface ServeMediaOptions {
  config?: IdentityMediaStorageConfig | null;
  fetchImpl?: FetchLike;
  getAccessToken?: (managedIdentityClientId: string) => Promise<string>;
}

function plain(status: number, text: string): Response {
  return new Response(text, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

export async function serveMedia(
  request: Request,
  segments: readonly string[],
  options: ServeMediaOptions = {}
): Promise<Response> {
  const config = options.config === undefined ? getIdentityMediaStorageConfig() : options.config;
  const name = segments.join('/');
  if (!config || !isServableBlobName(name)) return plain(404, 'Not found');

  const getAccessToken = options.getAccessToken ?? getStorageAccessToken;
  let token: string;
  try {
    token = await getAccessToken(config.managedIdentityClientId);
  } catch {
    return plain(503, 'Media is unavailable right now');
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    'x-ms-version': AZURE_STORAGE_API_VERSION,
  };
  for (const header of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(header);
    if (value) headers[header] = value;
  }

  const fetchImpl: FetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init));
  let upstream: Response;
  try {
    upstream = await fetchImpl(buildBlobUploadUrl(config.containerUrl, name), {
      method: request.method === 'HEAD' ? 'HEAD' : 'GET',
      headers,
    });
  } catch {
    return plain(502, 'Media is unavailable right now');
  }

  if (![200, 206, 304, 416].includes(upstream.status)) {
    // Release the storage connection: an unread error body keeps it open.
    await discardBody(upstream);
    return upstream.status === 404
      ? plain(404, 'Not found')
      : plain(502, 'Media is unavailable right now');
  }

  const responseHeaders: Record<string, string> = {
    'cache-control': MEDIA_CACHE_CONTROL,
    'x-content-type-options': 'nosniff',
  };
  for (const header of FORWARDED_RESPONSE_HEADERS) {
    const value = upstream.headers.get(header);
    if (value) responseHeaders[header] = value;
  }

  const sendsBody = request.method !== 'HEAD' && upstream.status !== 304;
  if (!sendsBody) await discardBody(upstream);
  const body = sendsBody ? upstream.body : null;
  return new Response(body, { status: upstream.status, headers: responseHeaders });
}
