/**
 * Media upload to Azure Blob Storage.
 *
 * Files are checked against an allowlist, sized, sniffed from their magic bytes and
 * then written with a single Put Blob request, either signed in with the app's
 * managed identity or through a container SAS URL. The SAS URL and the access token
 * are secrets: they are never logged, returned or included in error text.
 */

import { createHash, randomBytes } from 'node:crypto';
import { getMediaStorageConfig, usesManagedIdentity, type MediaStorageConfig } from './config';
import { getStorageAccessToken } from './identity';

export type MediaKind = 'image' | 'video';

export type AllowedMediaType =
  | 'image/jpeg'
  | 'image/png'
  | 'image/webp'
  | 'video/mp4'
  | 'video/quicktime';

interface MediaTypeRule {
  readonly ext: string;
  readonly maxBytes: number;
  readonly kind: MediaKind;
}

const MB = 1024 * 1024;

export const MEDIA_TYPE_RULES: Readonly<Record<AllowedMediaType, MediaTypeRule>> = {
  'image/jpeg': { ext: 'jpg', maxBytes: 8 * MB, kind: 'image' },
  'image/png': { ext: 'png', maxBytes: 8 * MB, kind: 'image' },
  'image/webp': { ext: 'webp', maxBytes: 8 * MB, kind: 'image' },
  'video/mp4': { ext: 'mp4', maxBytes: 250 * MB, kind: 'video' },
  'video/quicktime': { ext: 'mov', maxBytes: 250 * MB, kind: 'video' },
};

/** Largest multipart request the upload route reads (largest file plus form overhead). */
export const MAX_MEDIA_REQUEST_BYTES = 260 * MB;

export const AZURE_STORAGE_API_VERSION = '2023-11-03';
export const MEDIA_CACHE_CONTROL = 'public, max-age=31536000, immutable';

export type MediaUploadErrorCode =
  | 'MEDIA_STORAGE_UNCONFIGURED'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'MEDIA_TYPE_MISMATCH'
  | 'FILE_EMPTY'
  | 'FILE_TOO_LARGE'
  | 'MEDIA_STORAGE_REJECTED'
  | 'MEDIA_STORAGE_UNAVAILABLE';

export class MediaUploadError extends Error {
  readonly code: MediaUploadErrorCode;
  readonly status: number;

  constructor(code: MediaUploadErrorCode, message: string, status: number) {
    super(message);
    this.name = 'MediaUploadError';
    this.code = code;
    this.status = status;
  }
}

export interface ValidatedMedia {
  readonly contentType: AllowedMediaType;
  readonly ext: string;
  readonly kind: MediaKind;
  readonly size: number;
}

export interface UploadedMedia {
  readonly url: string;
  readonly contentType: AllowedMediaType;
  readonly size: number;
  readonly kind: MediaKind;
}

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface UploadMediaOptions {
  /** Storage config; defaults to getMediaStorageConfig(). */
  readonly config?: MediaStorageConfig | null;
  /** fetch implementation; defaults to the global fetch. */
  readonly fetchImpl?: FetchLike;
  /** Access token source for managed identity storage; defaults to the app's identity. */
  readonly getAccessToken?: (managedIdentityClientId: string) => Promise<string>;
  /** Clock used for the yyyy/mm part of the blob name. */
  readonly now?: Date;
}

function isAllowedMediaType(value: string): value is AllowedMediaType {
  return Object.prototype.hasOwnProperty.call(MEDIA_TYPE_RULES, value);
}

/** Lower-cases a declared MIME type and drops any parameters ("image/png; x=y"). */
function normalizeDeclaredType(declaredType: string): string {
  return declaredType.split(';')[0]?.trim().toLowerCase() ?? '';
}

function formatMegabytes(bytes: number): string {
  return `${Math.round(bytes / MB)} MB`;
}

/**
 * Checks that the declared type is allowed and the size is within its limit.
 * Call this before reading a file into memory.
 */
export function checkDeclaredMedia(declaredType: string, size: number): ValidatedMedia {
  const type = normalizeDeclaredType(declaredType);
  if (!isAllowedMediaType(type)) {
    throw new MediaUploadError(
      'UNSUPPORTED_MEDIA_TYPE',
      'Only JPEG, PNG and WebP images and MP4 and MOV videos can be uploaded.',
      415
    );
  }
  const rule = MEDIA_TYPE_RULES[type];
  if (!Number.isFinite(size) || size <= 0) {
    throw new MediaUploadError('FILE_EMPTY', 'The file is empty.', 400);
  }
  if (size > rule.maxBytes) {
    throw new MediaUploadError(
      'FILE_TOO_LARGE',
      `${rule.kind === 'image' ? 'Images' : 'Videos'} can be at most ${formatMegabytes(rule.maxBytes)}.`,
      413
    );
  }
  return { contentType: type, ext: rule.ext, kind: rule.kind, size };
}

function bytesEqual(bytes: Uint8Array, offset: number, expected: readonly number[]): boolean {
  if (bytes.length < offset + expected.length) return false;
  return expected.every((value, index) => bytes[offset + index] === value);
}

function asciiCodes(text: string): number[] {
  return [...text].map(char => char.charCodeAt(0));
}

type SniffedFamily = 'jpeg' | 'png' | 'webp' | 'isobmff';

/** Identifies the container format from the first bytes of the file. */
export function sniffMediaFamily(bytes: Uint8Array): SniffedFamily | null {
  if (bytesEqual(bytes, 0, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (bytesEqual(bytes, 0, [0x89, 0x50, 0x4e, 0x47])) return 'png';
  if (bytesEqual(bytes, 0, asciiCodes('RIFF')) && bytesEqual(bytes, 8, asciiCodes('WEBP'))) {
    return 'webp';
  }
  if (bytesEqual(bytes, 4, asciiCodes('ftyp'))) return 'isobmff';
  return null;
}

const FAMILY_BY_TYPE: Readonly<Record<AllowedMediaType, SniffedFamily>> = {
  'image/jpeg': 'jpeg',
  'image/png': 'png',
  'image/webp': 'webp',
  // MP4 and QuickTime share the ISO base media 'ftyp' box, so either declared video
  // type is accepted for it and the declared type decides the extension.
  'video/mp4': 'isobmff',
  'video/quicktime': 'isobmff',
};

/**
 * Validates a file's bytes against its declared type: allowlist, size limit and
 * magic bytes. Throws MediaUploadError on any failure.
 */
export function validateMedia(bytes: Uint8Array, declaredType: string): ValidatedMedia {
  const media = checkDeclaredMedia(declaredType, bytes.length);
  const family = sniffMediaFamily(bytes);
  if (family !== FAMILY_BY_TYPE[media.contentType]) {
    throw new MediaUploadError(
      'MEDIA_TYPE_MISMATCH',
      "The file's contents do not match its type.",
      415
    );
  }
  return media;
}

/** First 16 hex characters of sha256(userId); the raw id never appears in storage. */
export function hashUserId(userId: string): string {
  return createHash('sha256').update(userId, 'utf8').digest('hex').slice(0, 16);
}

/** `${userIdHash}/${yyyy}/${mm}/${24 random hex}.${ext}` with the date in UTC. */
export function buildBlobName(userId: string, ext: string, now: Date = new Date()): string {
  const yyyy = String(now.getUTCFullYear());
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const random = randomBytes(12).toString('hex');
  return `${hashUserId(userId)}/${yyyy}/${mm}/${random}.${ext}`;
}

function encodeBlobPath(blobName: string): string {
  return blobName.split('/').map(encodeURIComponent).join('/');
}

function joinPath(basePath: string, blobName: string): string {
  return `${basePath.replace(/\/+$/, '')}/${encodeBlobPath(blobName)}`;
}

/** The Put Blob URL: container path + blob name, carrying any SAS query unchanged. */
export function buildBlobUploadUrl(containerUrl: URL, blobName: string): string {
  const url = new URL(containerUrl.toString());
  url.pathname = joinPath(url.pathname, blobName);
  url.hash = '';
  return url.toString();
}

/** The public address of a blob: MEDIA_PUBLIC_BASE_URL + blob name, without query. */
export function buildPublicMediaUrl(publicBaseUrl: URL, blobName: string): string {
  const url = new URL(publicBaseUrl.toString());
  url.pathname = joinPath(url.pathname, blobName);
  url.search = '';
  url.hash = '';
  return url.toString();
}

/** Removes the SAS query, any signature parameter and any URL query from text. */
export function redactSas(text: string, containerSasUrl?: URL): string {
  let result = text;
  if (containerSasUrl) {
    const query = containerSasUrl.search.replace(/^\?/, '');
    const variants = new Set([query, safeDecode(query)]);
    for (const variant of variants) {
      if (variant) result = result.split(variant).join('[redacted]');
    }
  }
  return result
    .replace(/\b(sig|se|sp|sv|sr|st|spr|skoid|sktid|si)=[^&\s"'<>]*/gi, '$1=[redacted]')
    .replace(/(https?:\/\/[^\s"'<>?]+)\?[^\s"'<>]*/gi, '$1?[redacted]');
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function errorText(error: unknown): string {
  if (error instanceof Error) {
    const cause = error.cause instanceof Error ? `: ${error.cause.message}` : '';
    return `${error.name}: ${error.message}${cause}`;
  }
  return String(error);
}

/** Reads only the <Code> element from an Azure error body; the message can echo request details. */
async function readAzureErrorCode(response: Response): Promise<string | null> {
  try {
    const body = await response.text();
    const match = /<Code>([A-Za-z0-9]{1,100})<\/Code>/.exec(body);
    return match?.[1] ?? response.headers.get('x-ms-error-code');
  } catch {
    return null;
  }
}

function requireConfig(config: MediaStorageConfig | null | undefined): MediaStorageConfig {
  const resolved = config === undefined ? getMediaStorageConfig() : config;
  if (!resolved) {
    throw new MediaUploadError(
      'MEDIA_STORAGE_UNCONFIGURED',
      'Media storage is not set up yet. An administrator needs to add it.',
      503
    );
  }
  return resolved;
}

/**
 * Validates the bytes and stores them with a single Put Blob request.
 * Returns the public URL; the SAS URL never leaves this function.
 */
export async function uploadMedia(
  userId: string,
  bytes: Uint8Array<ArrayBuffer>,
  declaredType: string,
  options: UploadMediaOptions = {}
): Promise<UploadedMedia> {
  const config = requireConfig(options.config);
  const media = validateMedia(bytes, declaredType);
  const blobName = buildBlobName(userId, media.ext, options.now);
  const sasUrl = usesManagedIdentity(config) ? undefined : config.containerSasUrl;
  const uploadUrl = buildBlobUploadUrl(
    usesManagedIdentity(config) ? config.containerUrl : config.containerSasUrl,
    blobName
  );
  const fetchImpl: FetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init));

  const headers: Record<string, string> = {
    'x-ms-blob-type': 'BlockBlob',
    'x-ms-version': AZURE_STORAGE_API_VERSION,
    'Content-Type': media.contentType,
    'Cache-Control': MEDIA_CACHE_CONTROL,
    'x-ms-blob-content-type': media.contentType,
    'x-ms-blob-cache-control': MEDIA_CACHE_CONTROL,
    // Never overwrite: the name is random, so an existing blob means something is wrong.
    'If-None-Match': '*',
  };

  if (usesManagedIdentity(config)) {
    const getAccessToken = options.getAccessToken ?? getStorageAccessToken;
    try {
      headers.Authorization = `Bearer ${await getAccessToken(config.managedIdentityClientId)}`;
    } catch (error: unknown) {
      console.error('[media] Could not sign in to storage:', errorText(error));
      throw new MediaUploadError(
        'MEDIA_STORAGE_UNAVAILABLE',
        'Media storage could not be reached. Please try again.',
        502
      );
    }
  }

  let response: Response;
  try {
    response = await fetchImpl(uploadUrl, {
      method: 'PUT',
      headers,
      // The validated bytes go out as-is (no copy); fetch sets Content-Length from them.
      body: bytes,
    });
  } catch (error: unknown) {
    console.error('[media] Upload to storage failed:', redactSas(errorText(error), sasUrl));
    throw new MediaUploadError(
      'MEDIA_STORAGE_UNAVAILABLE',
      'Media storage could not be reached. Please try again.',
      502
    );
  }

  if (response.status !== 201) {
    const code = await readAzureErrorCode(response);
    console.error(
      '[media] Storage rejected upload:',
      redactSas(`status ${response.status}${code ? ` (${code})` : ''}`, sasUrl)
    );
    if (response.status === 401 || response.status === 403) {
      throw new MediaUploadError(
        'MEDIA_STORAGE_REJECTED',
        'Media storage refused the upload. An administrator should check the storage access settings.',
        502
      );
    }
    throw new MediaUploadError(
      'MEDIA_STORAGE_UNAVAILABLE',
      'Media storage could not save the file. Please try again.',
      502
    );
  }

  return {
    url: buildPublicMediaUrl(config.publicBaseUrl, blobName),
    contentType: media.contentType,
    size: media.size,
    kind: media.kind,
  };
}

/**
 * Checks a Blob/File's declared type and size before reading it into memory, then uploads it.
 */
export async function uploadMediaFile(
  userId: string,
  file: Blob,
  options: UploadMediaOptions = {}
): Promise<UploadedMedia> {
  requireConfig(options.config);
  checkDeclaredMedia(file.type, file.size);
  const bytes = new Uint8Array(await file.arrayBuffer());
  return uploadMedia(userId, bytes, file.type, options);
}
