export type ContentStatus =
  | 'pending'
  | 'scheduled'
  | 'queued'
  | 'processing'
  | 'published'
  | 'failed';

export interface SchedulerJobSnapshot {
  id: string;
  contentId: string;
  status:
    | 'pending'
    | 'scheduled'
    | 'processing'
    | 'published'
    | 'failed'
    | 'dead'
    | 'reconciliation_required'
    | 'cancelled';
}

interface SchedulerJobsResponse {
  jobs?: SchedulerJobSnapshot[];
  total?: number;
}

export interface StoredPlatform {
  slug: string;
  name: string;
  enabled: boolean;
  hashtags: string;
}

export interface StoredContent {
  id: string;
  title: string;
  body: string;
  summary: string;
  platforms: StoredPlatform[];
  status: ContentStatus;
  scheduledTime: string;
  createdAt: string;
  updatedAt: string;
  schedulerJobIds?: string[];
}

export const CONTENT_STORAGE_KEY = 'omnipost_content_drafts';

/**
 * The prefix of one account's localStorage keys. Each item is stored under its own key, so
 * two tabs saving different drafts never overwrite each other's list, and a different
 * account signed in on the same browser never sees them.
 */
export function contentKeyPrefix(ownerId: string): string {
  return `${CONTENT_STORAGE_KEY}:${ownerId}:`;
}

/** The localStorage key for one item of one account. */
export function contentItemKey(ownerId: string, contentId: string): string {
  return `${contentKeyPrefix(ownerId)}${contentId}`;
}

type StorageArea = 'local' | 'session';

/** Reading a storage object can itself throw when the browser blocks storage. */
function getStorage(area: StorageArea): Storage | null {
  try {
    return area === 'local' ? globalThis.window.localStorage : globalThis.window.sessionStorage;
  } catch {
    return null;
  }
}

function isStoredContent(value: unknown): value is StoredContent {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { id?: unknown }).id === 'string' &&
    Boolean((value as { id: string }).id)
  );
}

function readList(area: StorageArea, key: string): StoredContent[] {
  try {
    const raw = getStorage(area)?.getItem(key);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter(isStoredContent) : [];
  } catch {
    return [];
  }
}

function writeList(area: StorageArea, key: string, items: StoredContent[]): boolean {
  try {
    const storage = getStorage(area);
    if (!storage) return false;
    storage.setItem(key, JSON.stringify(items));
    return true;
  } catch {
    return false;
  }
}

function readOwnerItems(ownerId: string): StoredContent[] {
  const storage = getStorage('local');
  if (!storage) return [];
  const prefix = contentKeyPrefix(ownerId);
  const items: StoredContent[] = [];
  try {
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (!key?.startsWith(prefix)) continue;
      try {
        const parsed: unknown = JSON.parse(storage.getItem(key) ?? 'null');
        if (isStoredContent(parsed)) items.push(parsed);
      } catch {
        // Skip one unreadable item rather than hiding the rest.
      }
    }
  } catch {
    return items;
  }
  return items;
}

function readOwnerItem(ownerId: string, contentId: string): StoredContent | null {
  try {
    const raw = getStorage('local')?.getItem(contentItemKey(ownerId, contentId));
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return isStoredContent(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeOwnerItem(ownerId: string, item: StoredContent): boolean {
  try {
    const storage = getStorage('local');
    if (!storage) return false;
    storage.setItem(contentItemKey(ownerId, item.id), JSON.stringify(item));
    return true;
  } catch {
    return false;
  }
}

function byNewestFirst(a: StoredContent, b: StoredContent): number {
  return (b.createdAt || '').localeCompare(a.createdAt || '');
}

/**
 * Content and drafts for the signed-in account, kept in localStorage so they survive closing
 * the tab. Older builds kept drafts in sessionStorage under one shared key with no record of
 * who wrote them. That copy is still shown in the tab that holds it, as before, but it is
 * never moved into an account or deleted: an account only owns what it saves itself.
 * Without an account, drafts stay in sessionStorage for this tab only.
 */
export function loadStoredContent(ownerId?: string | null): StoredContent[] {
  if (globalThis.window === undefined) return [];
  const tabOnly = readList('session', CONTENT_STORAGE_KEY);
  if (!ownerId) return tabOnly.sort(byNewestFirst);

  const owned = readOwnerItems(ownerId);
  const ownedIds = new Set(owned.map(item => item.id));
  return [...owned, ...tabOnly.filter(item => !ownedIds.has(item.id))].sort(byNewestFirst);
}

/**
 * False when this browser blocks the storage the content list lives in. `loadStoredContent`
 * returns [] in that case, which is indistinguishable from "nothing saved", so anything that
 * counts content must ask this first rather than report zero.
 */
export function canReadStoredContent(): boolean {
  if (globalThis.window === undefined) return false;
  try {
    const local = getStorage('local');
    const session = getStorage('session');
    if (!local || !session) return false;
    local.getItem(CONTENT_STORAGE_KEY);
    session.getItem(CONTENT_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

/** Returns false when the browser refused to store an item (blocked storage, quota). */
export function saveStoredContent(items: StoredContent[], ownerId?: string | null): boolean {
  if (globalThis.window === undefined) return false;
  if (!ownerId) return writeList('session', CONTENT_STORAGE_KEY, items);
  return items.map(item => writeOwnerItem(ownerId, item)).every(Boolean);
}

/**
 * Saves one item, replacing an earlier save of the same id instead of adding a copy. For an
 * account this writes only that item's own key, so saves of other items in other tabs are
 * never undone by it.
 */
export function upsertStoredContent(item: StoredContent, ownerId?: string | null): boolean {
  if (globalThis.window === undefined) return false;
  if (ownerId) {
    const existing = readOwnerItem(ownerId, item.id);
    return writeOwnerItem(ownerId, {
      ...item,
      createdAt: existing?.createdAt || item.createdAt,
    });
  }
  const items = readList('session', CONTENT_STORAGE_KEY);
  const index = items.findIndex(existing => existing.id === item.id);
  if (index === -1) return writeList('session', CONTENT_STORAGE_KEY, [item, ...items]);
  const next = [...items];
  next[index] = { ...item, createdAt: items[index].createdAt || item.createdAt };
  return writeList('session', CONTENT_STORAGE_KEY, next);
}

export function getContentStatusLabel(status: ContentStatus, schedulerJobIds?: string[]): string {
  if (
    !schedulerJobIds?.length &&
    (status === 'scheduled' || status === 'queued' || status === 'processing')
  ) {
    return 'Tracking unavailable';
  }

  switch (status) {
    case 'queued':
      return 'Queued';
    case 'processing':
      return 'Publishing';
    case 'scheduled':
      return 'Scheduled';
    case 'published':
      return 'Published';
    case 'failed':
      return 'Needs attention';
    default:
      return 'Draft';
  }
}

export function synchronizeContentStatuses(
  items: StoredContent[],
  schedulerJobs: SchedulerJobSnapshot[]
): StoredContent[] {
  const jobsById = new Map(schedulerJobs.map(job => [job.id, job]));

  return items.map(item => {
    const matchingJobs = item.schedulerJobIds
      ?.map(jobId => jobsById.get(jobId))
      .filter((job): job is SchedulerJobSnapshot => Boolean(job && job.contentId === item.id));

    if (!matchingJobs?.length || matchingJobs.length !== item.schedulerJobIds?.length) return item;

    const statuses = matchingJobs.map(job => job.status);
    let status: ContentStatus;

    if (
      statuses.some(value =>
        ['failed', 'dead', 'reconciliation_required', 'cancelled'].includes(value)
      )
    ) {
      status = 'failed';
    } else if (statuses.every(value => value === 'published')) {
      status = 'published';
    } else if (statuses.some(value => value === 'processing')) {
      status = 'processing';
    } else if (statuses.some(value => value === 'scheduled' || value === 'pending')) {
      status = 'scheduled';
    } else {
      status = item.status;
    }

    return status === item.status ? item : { ...item, status };
  });
}

/**
 * Content whose scheduler jobs were not all found in a successful check, so its status is
 * still this browser's last record and not one the scheduler confirmed.
 */
export function findUnconfirmedContent(
  items: StoredContent[],
  schedulerJobs: SchedulerJobSnapshot[]
): StoredContent[] {
  const jobsById = new Map(schedulerJobs.map(job => [job.id, job]));
  return items.filter(
    item =>
      (item.schedulerJobIds?.length ?? 0) > 0 &&
      item.schedulerJobIds!.some(jobId => jobsById.get(jobId)?.contentId !== item.id)
  );
}

export async function fetchAllSchedulerJobs(signal?: AbortSignal): Promise<SchedulerJobSnapshot[]> {
  const jobs: SchedulerJobSnapshot[] = [];
  const limit = 500;
  let offset = 0;

  while (true) {
    const response = await fetch(`/api/scheduler?limit=${limit}&offset=${offset}`, { signal });
    if (!response.ok) throw new Error('Unable to load scheduler status');

    const payload = (await response.json()) as SchedulerJobsResponse;
    const page = payload.jobs ?? [];
    jobs.push(...page);

    if (page.length === 0 || jobs.length >= (payload.total ?? 0)) return jobs;
    offset += page.length;
  }
}

export function formatContentDate(iso: string, includeTime = false): string {
  if (!iso) return 'Not scheduled';

  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Not scheduled';

  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    ...(includeTime ? { hour: 'numeric', minute: '2-digit' } : {}),
  });
}
