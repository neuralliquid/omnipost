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
 * The localStorage key for one account's content. Drafts outlive the tab, so each account
 * keeps its own list and a different account signed in on the same browser never sees them.
 */
export function contentStorageKey(ownerId: string): string {
  return `${CONTENT_STORAGE_KEY}:${ownerId}`;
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

function readList(area: StorageArea, key: string): StoredContent[] {
  try {
    const raw = getStorage(area)?.getItem(key);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as StoredContent[]) : [];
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

function newerOf(a: StoredContent, b: StoredContent): StoredContent {
  return (b.updatedAt || '') > (a.updatedAt || '') ? b : a;
}

/**
 * Content and drafts for the signed-in account, kept in localStorage so they survive closing
 * the tab. Older builds kept them in sessionStorage under one shared key; that copy belongs to
 * whoever is using this tab, so it is moved into their list the first time it is read.
 * Without an account, drafts stay in sessionStorage for this tab only.
 */
export function loadStoredContent(ownerId?: string | null): StoredContent[] {
  if (globalThis.window === undefined) return [];
  if (!ownerId) return readList('session', CONTENT_STORAGE_KEY);

  const key = contentStorageKey(ownerId);
  const durable = readList('local', key);
  const legacy = readList('session', CONTENT_STORAGE_KEY);
  if (legacy.length === 0) return durable;

  const byId = new Map(durable.map(item => [item.id, item]));
  for (const item of legacy) {
    const existing = byId.get(item.id);
    byId.set(item.id, existing ? newerOf(existing, item) : item);
  }
  const merged = [...byId.values()].sort((a, b) =>
    (b.createdAt || '').localeCompare(a.createdAt || '')
  );
  if (writeList('local', key, merged)) {
    try {
      getStorage('session')?.removeItem(CONTENT_STORAGE_KEY);
    } catch {
      // The legacy copy stays; it is merged again next time.
    }
  }
  return merged;
}

/** Returns false when the browser refused to store the list (blocked storage, quota). */
export function saveStoredContent(items: StoredContent[], ownerId?: string | null): boolean {
  if (globalThis.window === undefined) return false;
  return ownerId
    ? writeList('local', contentStorageKey(ownerId), items)
    : writeList('session', CONTENT_STORAGE_KEY, items);
}

/** Saves one item, replacing an earlier save of the same id instead of adding a copy. */
export function upsertStoredContent(item: StoredContent, ownerId?: string | null): boolean {
  const items = loadStoredContent(ownerId);
  const index = items.findIndex(existing => existing.id === item.id);
  if (index === -1) {
    return saveStoredContent([item, ...items], ownerId);
  }
  const next = [...items];
  next[index] = { ...item, createdAt: items[index].createdAt || item.createdAt };
  return saveStoredContent(next, ownerId);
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
