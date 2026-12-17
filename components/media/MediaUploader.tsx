'use client';

import { useCallback, useId, useState, type ChangeEvent } from 'react';
import Button from '@/components/ui/Button';
import { PendingNotice } from '@/components/setup/PendingNotice';
import styles from '@/styles/MediaUploader.module.css';

export const DEFAULT_MEDIA_ACCEPT = 'image/jpeg,image/png,image/webp,video/mp4,video/quicktime';

const VIDEO_EXTENSIONS = /\.(mp4|mov)$/i;

interface MediaUploaderProps {
  readonly value: string[];
  readonly onChange: (urls: string[]) => void;
  readonly max?: number;
  readonly accept?: string;
  /** Visible label for the file input. */
  readonly label?: string;
}

interface UploadResponse {
  url: string;
  contentType: string;
  size: number;
  kind: 'image' | 'video';
}

interface UploadProgress {
  current: number;
  total: number;
  fileName: string;
}

function isUploadResponse(value: unknown): value is UploadResponse {
  return (
    typeof value === 'object' &&
    value !== null &&
    'url' in value &&
    typeof (value as { url: unknown }).url === 'string'
  );
}

function readErrorMessage(body: unknown, status: number): string {
  if (typeof body === 'object' && body !== null) {
    const record = body as { message?: unknown; error?: unknown };
    if (typeof record.message === 'string' && record.message) return record.message;
    if (typeof record.error === 'string' && record.error) return record.error;
  }
  if (status === 401) return 'Please sign in again to upload files.';
  if (status === 413) return 'The file is too large.';
  return 'The upload failed. Please try again.';
}

async function uploadOne(file: File): Promise<UploadResponse> {
  const form = new FormData();
  form.append('file', file);
  const response = await fetch('/api/media', { method: 'POST', body: form });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error(readErrorMessage(body, response.status));
  if (!isUploadResponse(body)) throw new Error('The upload failed. Please try again.');
  return body;
}

function fileNameFromUrl(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname.split('/').pop() ?? url);
  } catch {
    return url;
  }
}

/** Uploads images and videos to /api/media and keeps the list of public URLs. */
export function MediaUploader({
  value,
  onChange,
  max = 10,
  accept = DEFAULT_MEDIA_ACCEPT,
  label = 'Add images or videos',
}: MediaUploaderProps) {
  const inputId = useId();
  const hintId = `${inputId}-hint`;
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  const remaining = Math.max(0, max - value.length);
  const isUploading = progress !== null;

  const handleFiles = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const selected = Array.from(event.target.files ?? []);
      event.target.value = '';
      if (selected.length === 0) return;

      const nextErrors: string[] = [];
      const files = selected.slice(0, remaining);
      if (selected.length > files.length) {
        nextErrors.push(
          `Only ${max} files can be attached. ${selected.length - files.length} not uploaded.`
        );
      }

      let urls = [...value];
      for (const [index, file] of files.entries()) {
        setProgress({ current: index + 1, total: files.length, fileName: file.name });
        try {
          const uploaded = await uploadOne(file);
          urls = [...urls, uploaded.url];
          onChange(urls);
        } catch (error: unknown) {
          const message = error instanceof Error ? error.message : 'The upload failed.';
          nextErrors.push(`${file.name}: ${message}`);
        }
      }

      setProgress(null);
      setErrors(nextErrors);
    },
    [max, onChange, remaining, value]
  );

  const handleRemove = (url: string) => {
    onChange(value.filter(item => item !== url));
  };

  return (
    <div className={styles.uploader}>
      <PendingNotice features={['media']} label="Media upload" />

      <label htmlFor={inputId} className={styles.label}>
        {label}
      </label>
      <input
        id={inputId}
        type="file"
        accept={accept}
        multiple={remaining > 1}
        disabled={isUploading || remaining === 0}
        onChange={event => void handleFiles(event)}
        aria-describedby={hintId}
        className={styles.input}
      />
      <p id={hintId} className={styles.hint}>
        JPEG, PNG or WebP images up to 8 MB; MP4 or MOV videos up to 250 MB.{' '}
        {remaining === 0 ? `Limit of ${max} reached.` : `${value.length} of ${max} attached.`}
      </p>

      <div className={styles.status} role="status" aria-live="polite">
        {progress
          ? `Uploading ${progress.fileName} (${progress.current} of ${progress.total})…`
          : ''}
      </div>

      {errors.length > 0 && (
        <ul className={styles.errors} role="alert">
          {errors.map(message => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      )}

      {value.length > 0 && (
        <ul className={styles.grid} aria-label="Attached media">
          {value.map((url, index) => {
            const name = fileNameFromUrl(url);
            const isVideo = VIDEO_EXTENSIONS.test(name);
            return (
              <li key={url} className={styles.item}>
                {isVideo ? (
                  <video
                    className={styles.thumb}
                    src={url}
                    controls
                    preload="metadata"
                    aria-label={`Attached video ${index + 1}`}
                  />
                ) : (
                  <img
                    className={styles.thumb}
                    src={url}
                    alt={`Attached image ${index + 1}`}
                    loading="lazy"
                  />
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => handleRemove(url)}
                  disabled={isUploading}
                  aria-label={`Remove ${isVideo ? 'video' : 'image'} ${index + 1}`}
                >
                  Remove
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export default MediaUploader;
