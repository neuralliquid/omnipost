/**
 * Hands content that finished human review to the Create Content page, which owns the real
 * per-platform publish path (the scheduler, with each platform's readiness checks). The review
 * page itself publishes nothing.
 */

export const REVIEW_HANDOFF_KEY = 'omnipost_review_handoff';

const MAX_TITLE_LENGTH = 80;

export interface ReviewHandoff {
  title: string;
  body: string;
  /** Set when review generated an image. Create Content publishes text only, so it is not attached. */
  imageUrl?: string;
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
  now: Date = new Date()
): ReviewHandoff {
  const body = reviewDataToText(summary);
  return {
    title: deriveTitle(body),
    body,
    imageUrl: imageUrlOf(image),
    createdAt: now.toISOString(),
  };
}

/** Returns false when the browser would not store the hand-off, so the caller can say so. */
export function saveReviewHandoff(handoff: ReviewHandoff): boolean {
  if (typeof window === 'undefined' || !handoff.body) return false;
  try {
    sessionStorage.setItem(REVIEW_HANDOFF_KEY, JSON.stringify(handoff));
    return true;
  } catch {
    return false;
  }
}

/** Reads the pending hand-off once and removes it, so a reload does not apply it twice. */
export function takeReviewHandoff(): ReviewHandoff | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(REVIEW_HANDOFF_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(REVIEW_HANDOFF_KEY);
    const parsed = JSON.parse(raw) as Partial<ReviewHandoff>;
    if (typeof parsed.body !== 'string' || !parsed.body.trim()) return null;
    return {
      title: typeof parsed.title === 'string' ? parsed.title : '',
      body: parsed.body,
      imageUrl: typeof parsed.imageUrl === 'string' ? parsed.imageUrl : undefined,
      createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : '',
    };
  } catch {
    return null;
  }
}
