import {
  canReadStoredContent,
  CONTENT_STORAGE_KEY,
  contentItemKey,
  fetchAllSchedulerJobs,
  findUnconfirmedContent,
  getContentStatusLabel,
  loadStoredContent,
  synchronizeContentStatuses,
  upsertStoredContent,
  type StoredContent,
} from '@/lib/content/local-content';

const baseContent: StoredContent = {
  id: 'content-1',
  title: 'Post',
  body: 'Post body',
  summary: '',
  platforms: [],
  status: 'scheduled',
  scheduledTime: '2026-07-27T10:00:00.000Z',
  createdAt: '2026-07-27T09:00:00.000Z',
  updatedAt: '2026-07-27T09:00:00.000Z',
  schedulerJobIds: ['job-1', 'job-2'],
};

describe('synchronizeContentStatuses', () => {
  it('shows published only when every linked scheduler job is published', () => {
    expect(
      synchronizeContentStatuses(
        [baseContent],
        [
          { id: 'job-1', contentId: 'content-1', status: 'published' },
          { id: 'job-2', contentId: 'content-1', status: 'published' },
        ]
      )
    ).toEqual([expect.objectContaining({ status: 'published' })]);
  });

  it('shows publishing while a linked scheduler job is processing', () => {
    expect(
      synchronizeContentStatuses(
        [baseContent],
        [
          { id: 'job-1', contentId: 'content-1', status: 'published' },
          { id: 'job-2', contentId: 'content-1', status: 'processing' },
        ]
      )
    ).toEqual([expect.objectContaining({ status: 'processing' })]);
  });

  it('keeps an unlinked legacy content card unchanged', () => {
    const legacy = { ...baseContent, schedulerJobIds: undefined, status: 'queued' as const };
    expect(
      synchronizeContentStatuses(
        [legacy],
        [{ id: 'job-1', contentId: 'content-1', status: 'published' }]
      )
    ).toEqual([legacy]);
  });

  it('does not adopt a job whose content ID does not match the card', () => {
    expect(
      synchronizeContentStatuses(
        [baseContent],
        [
          { id: 'job-1', contentId: 'other-content', status: 'published' },
          { id: 'job-2', contentId: 'content-1', status: 'published' },
        ]
      )
    ).toEqual([baseContent]);
  });

  it('does not present a legacy scheduled status as live tracking', () => {
    expect(getContentStatusLabel('scheduled')).toBe('Tracking unavailable');
  });
});

describe('fetchAllSchedulerJobs', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('loads every scheduler page before deriving content status', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          jobs: [{ id: 'job-1', contentId: 'content-1', status: 'scheduled' }],
          total: 2,
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          jobs: [{ id: 'job-2', contentId: 'content-1', status: 'published' }],
          total: 2,
        }),
      });

    await expect(fetchAllSchedulerJobs()).resolves.toHaveLength(2);
    expect(global.fetch).toHaveBeenNthCalledWith(1, '/api/scheduler?limit=500&offset=0', {
      signal: undefined,
    });
    expect(global.fetch).toHaveBeenNthCalledWith(2, '/api/scheduler?limit=500&offset=1', {
      signal: undefined,
    });
  });
});

describe('findUnconfirmedContent', () => {
  it('lists content whose scheduler jobs were not all found, so its status is unconfirmed', () => {
    const untracked = { ...baseContent, id: 'content-3', schedulerJobIds: undefined };
    const confirmed = { ...baseContent, id: 'content-2', schedulerJobIds: ['job-3'] };
    const missingOne = baseContent;

    expect(
      findUnconfirmedContent(
        [missingOne, confirmed, untracked],
        [
          { id: 'job-1', contentId: 'content-1', status: 'scheduled' },
          { id: 'job-3', contentId: 'content-2', status: 'published' },
        ]
      ).map(item => item.id)
    ).toEqual(['content-1']);
  });

  it('treats a job linked to other content as missing', () => {
    expect(
      findUnconfirmedContent(
        [baseContent],
        [
          { id: 'job-1', contentId: 'content-1', status: 'scheduled' },
          { id: 'job-2', contentId: 'other', status: 'scheduled' },
        ]
      )
    ).toHaveLength(1);
  });
});

describe('durable content storage', () => {
  const owner = 'user-1';

  afterEach(() => {
    jest.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it("keeps an account's drafts in localStorage so they survive closing the tab", () => {
    expect(upsertStoredContent({ ...baseContent, status: 'pending' }, owner)).toBe(true);
    expect(
      JSON.parse(localStorage.getItem(contentItemKey(owner, baseContent.id)) ?? 'null')
    ).toEqual(expect.objectContaining({ id: baseContent.id, status: 'pending' }));
    expect(sessionStorage.getItem(CONTENT_STORAGE_KEY)).toBeNull();
  });

  it("never shows one account's drafts to another account on the same browser", () => {
    upsertStoredContent({ ...baseContent, title: 'Private draft' }, owner);

    expect(loadStoredContent('user-2')).toEqual([]);
    expect(loadStoredContent(null)).toEqual([]);
    expect(loadStoredContent(owner).map(item => item.title)).toEqual(['Private draft']);
  });

  it('keeps drafts for this tab only when nobody is signed in', () => {
    expect(upsertStoredContent(baseContent, null)).toBe(true);
    expect(JSON.parse(sessionStorage.getItem(CONTENT_STORAGE_KEY) ?? '[]')).toHaveLength(1);
    expect(localStorage.length).toBe(0);
  });

  it('updates an earlier save of the same content instead of adding a copy', () => {
    upsertStoredContent({ ...baseContent, title: 'First' }, owner);
    upsertStoredContent(
      {
        ...baseContent,
        title: 'Second',
        createdAt: '2026-07-28T09:00:00.000Z',
        updatedAt: '2026-07-28T09:00:00.000Z',
      },
      owner
    );

    const stored = loadStoredContent(owner);
    expect(stored).toHaveLength(1);
    expect(stored[0].title).toBe('Second');
    expect(stored[0].createdAt).toBe(baseContent.createdAt);
  });

  it("shows this tab's drafts from older builds without moving them into the account", () => {
    upsertStoredContent({ ...baseContent, title: 'Saved by the account' }, owner);
    sessionStorage.setItem(
      CONTENT_STORAGE_KEY,
      JSON.stringify([
        { ...baseContent, title: 'Older tab copy' },
        { ...baseContent, id: 'content-2', title: 'Only in this tab' },
      ])
    );

    const stored = loadStoredContent(owner);
    expect(stored.map(item => item.title).sort()).toEqual([
      'Only in this tab',
      'Saved by the account',
    ]);
    // The older copy is neither deleted nor given to whoever happened to read it.
    expect(JSON.parse(sessionStorage.getItem(CONTENT_STORAGE_KEY) ?? '[]')).toHaveLength(2);
    expect(localStorage.getItem(contentItemKey(owner, 'content-2'))).toBeNull();
    expect(
      loadStoredContent('user-2')
        .map(item => item.title)
        .sort()
    ).toEqual(['Older tab copy', 'Only in this tab']);
  });

  it('keeps both drafts when two tabs save different content', () => {
    // Tab A and tab B each save their own draft; neither save rewrites the other's.
    const setItem = jest.spyOn(Storage.prototype, 'setItem');
    upsertStoredContent({ ...baseContent, id: 'tab-a', title: 'From tab A' }, owner);
    upsertStoredContent({ ...baseContent, id: 'tab-b', title: 'From tab B' }, owner);

    expect(setItem.mock.calls.map(call => call[0])).toEqual([
      contentItemKey(owner, 'tab-a'),
      contentItemKey(owner, 'tab-b'),
    ]);
    expect(
      loadStoredContent(owner)
        .map(item => item.title)
        .sort()
    ).toEqual(['From tab A', 'From tab B']);
  });

  it('skips one unreadable item instead of hiding the rest', () => {
    upsertStoredContent(baseContent, owner);
    localStorage.setItem(contentItemKey(owner, 'broken'), '{not json');
    expect(loadStoredContent(owner).map(item => item.id)).toEqual([baseContent.id]);
  });

  it('reports a failed save instead of pretending it worked', () => {
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    expect(upsertStoredContent(baseContent, owner)).toBe(false);
  });

  it('stays usable when the browser blocks storage entirely', () => {
    jest.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    jest.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new Error('SecurityError');
    });

    expect(loadStoredContent(owner)).toEqual([]);
    expect(upsertStoredContent(baseContent, owner)).toBe(false);
    expect(upsertStoredContent(baseContent, null)).toBe(false);
  });
});

describe('canReadStoredContent', () => {
  afterEach(() => jest.restoreAllMocks());

  test('is true when both storage areas can be read', () => {
    expect(canReadStoredContent()).toBe(true);
  });

  test('is false when the browser blocks storage, so an empty list is not trusted', () => {
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    expect(canReadStoredContent()).toBe(false);
  });
});
