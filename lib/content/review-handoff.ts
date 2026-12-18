/**
 * Hands content that finished human review to the Create Content page, which owns the real
 * per-platform publish path (the scheduler, with each platform's readiness checks). The review
 * page itself publishes nothing.
 */

export const REVIEW_HANDOFF_KEY = 'omnipost_review_handoff';

const MAX_TITLE_LENGTH = 80;
/** A hand-off older than this is dropped: it was left behind, not just sent. */
export const REVIEW_HANDOFF_MAX_AGE_MS = 60 * 60 * 1000;

export interface ReviewHandoff {
  title: string;
  body: string;
  /** Set when review generated an image. Create Content publishes text only, so it is not attached. */
  imageUrl?: string;
  /** The account that reviewed the content. Only that account may pick it up. */
  ownerId: string;
  createdAt: string;
}

/** Reads text out of an AI result that may be a string or an object with a text field. */
export function reviewDataToText(data: unknown): string {
  if (typeof data === 'string') return data.trim();
  if (typeof data === 'object' && data !== null) {
    for (const field of ['summary', 'text', 'content'] as const) {
      const value = (data as Record<string, unknown>)[field];
      if (typeof value === 'string' && value.trim()) return value.trim();
    }
  }
  if (data === null || data === undefined) return '';
  return JSON.stringify(data);
}

function deriveTitle(body: string): string {
  const firstLine =
    body
      .split('\n')
      .find(line => line.trim())
      ?.trim() ?? '';
  if (firstLine.length <= MAX_TITLE_LENGTH) return firstLine;
  return `${firstLine.slice(0, MAX_TITLE_LENGTH - 3).trimEnd()}...`;
}

function imageUrlOf(image: unknown): string | undefined {
  if (typeof image === 'object' && image !== null && 'imageUrl' in image) {
    const url = (image as { imageUrl: unknown }).imageUrl;
    return typeof url === 'string' && url ? url : undefined;
  }
  return undefined;
}

export function buildReviewHandoff(
  summary: unknown,
  image: unknown,
  ownerId: string,
  now: Date = new Date()
): ReviewHandoff {
  const body = reviewDataToText(summary);
  return {
    title: deriveTitle(body),
    body,
    imageUrl: imageUrlOf(image),
    ownerId,
    createdAt: now.toISOString(),
  };
}

/** Returns false when the browser would not store the hand-off, so the caller can say so. */
export function saveReviewHandoff(handoff: ReviewHandoff): boolean {
  if (typeof window === 'undefined' || !handoff.body || !handoff.ownerId) return false;
  try {
    sessionStorage.setItem(REVIEW_HANDOFF_KEY, JSON.stringify(handoff));
    return true;
  } catch {
    return false;
  }
}

/**
 * Reads the pending hand-off once and removes it, so a reload does not apply it twice. It is
 * returned only to the account that made it and only while it is recent, so a different
 * account later using the same tab never sees another account's reviewed text.
 */
export function takeReviewHandoff(
  ownerId: string | null,
  now: Date = new Date()
): ReviewHandoff | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(REVIEW_HANDOFF_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(REVIEW_HANDOFF_KEY);
    const parsed = JSON.parse(raw) as Partial<ReviewHandoff>;
    if (typeof parsed.body !== 'string' || !parsed.body.trim()) return null;
    if (!ownerId || parsed.ownerId !== ownerId) return null;
    const createdAt = typeof parsed.createdAt === 'string' ? Date.parse(parsed.createdAt) : NaN;
    if (Number.isNaN(createdAt) || now.getTime() - createdAt > REVIEW_HANDOFF_MAX_AGE_MS) {
      return null;
    }
    return {
      title: typeof parsed.title === 'string' ? parsed.title : '',
      body: parsed.body,
      imageUrl: typeof parsed.imageUrl === 'string' ? parsed.imageUrl : undefined,
      ownerId,
      createdAt: parsed.createdAt as string,
    };
  } catch {
    return null;
  }
}
