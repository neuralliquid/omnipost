/**
 * Hashtag entry for Create Content. Users type "#launch, Product Hunt  #AI" in every shape, so the
 * field is normalised rather than rejected: split on commas/whitespace, drop the leading #s and any
 * character a hashtag cannot contain, de-duplicate case-insensitively and re-add one #.
 */
export interface ParsedHashtags {
  readonly tags: readonly string[];
  /** Entries that contained nothing usable (e.g. "#", "!!!"), so the UI can say they were dropped. */
  readonly dropped: readonly string[];
}

export function parseHashtags(value: string): ParsedHashtags {
  const seen = new Set<string>();
  const tags: string[] = [];
  const dropped: string[] = [];

  for (const raw of value.split(/[\s,]+/)) {
    if (!raw) continue;
    const word = raw.replace(/^#+/, '').replaceAll(/[^\p{L}\p{N}_]/gu, '');
    if (!word) {
      dropped.push(raw);
      continue;
    }
    const key = word.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(`#${word}`);
  }
  return { tags, dropped };
}

export function formatHashtags(value: string): string {
  return parseHashtags(value).tags.join(', ');
}
