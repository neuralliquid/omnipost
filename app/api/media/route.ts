import { NextResponse } from 'next/server';
import { getVerifiedCurrentUserId, isAuthenticated } from '@/app/api/_utils/auth';
import { createErrorResponse, Errors, withErrorHandling } from '@/app/api/_utils/errors';
import { RateLimitPresets, withRateLimit } from '@/app/api/_utils/rateLimit';
import { getMediaStorageConfig } from '@/lib/media/config';
import { MAX_MEDIA_REQUEST_BYTES, MediaUploadError, uploadMediaFile } from '@/lib/media/upload';
import { readLimitedFormData, RequestTooLargeError } from '@/lib/media/request';

export const runtime = 'nodejs';

function mediaError(error: MediaUploadError): NextResponse {
  return createErrorResponse(error.message, error.status, undefined, error.code);
}

/**
 * POST /api/media: multipart/form-data with one field "file".
 * 201 { url, contentType, size, kind } on success; { message, code } on failure.
 */
export const POST = withRateLimit(
  withErrorHandling(async (request: Request) => {
    if (!(await isAuthenticated())) return Errors.unauthorized();
    const userId = await getVerifiedCurrentUserId();
    if (!userId) return Errors.unauthorized();

    const config = getMediaStorageConfig();
    if (!config) {
      return createErrorResponse(
        'Media storage is not set up yet. An administrator needs to add it.',
        503,
        undefined,
        'MEDIA_STORAGE_UNCONFIGURED'
      );
    }

    const declaredLength = Number(request.headers.get('content-length') ?? '');
    if (Number.isFinite(declaredLength) && declaredLength > MAX_MEDIA_REQUEST_BYTES) {
      return createErrorResponse(
        'The upload is too large. Videos can be at most 250 MB and images 8 MB.',
        413,
        undefined,
        'FILE_TOO_LARGE'
      );
    }

    const contentType = request.headers.get('content-type') ?? '';
    if (!contentType.toLowerCase().startsWith('multipart/form-data')) {
      return createErrorResponse(
        'Send the file as multipart/form-data in a field named "file".',
        415,
        undefined,
        'UNSUPPORTED_MEDIA_TYPE'
      );
    }

    let form: FormData;
    try {
      form = await readLimitedFormData(request, contentType, MAX_MEDIA_REQUEST_BYTES);
    } catch (error: unknown) {
      if (error instanceof RequestTooLargeError) {
        return createErrorResponse(
          'The upload is too large. Videos can be at most 250 MB and images 8 MB.',
          413,
          undefined,
          'FILE_TOO_LARGE'
        );
      }
      return Errors.badRequest('The upload could not be read. Please try again.');
    }

    const entries = form.getAll('file');
    if (entries.length !== 1) {
      return Errors.badRequest('Send exactly one file in a field named "file".');
    }
    const file = entries[0];
    if (typeof file === 'string') {
      return Errors.badRequest('The "file" field must be a file.');
    }

    try {
      const uploaded = await uploadMediaFile(userId, file, { config });
      return NextResponse.json(uploaded, { status: 201 });
    } catch (error: unknown) {
      if (error instanceof MediaUploadError) return mediaError(error);
      throw error;
    }
  }),
  '/api/media',
  RateLimitPresets.GENERAL,
  'GENERAL'
);
