import {
  WORK_IN_PROGRESS_KEY,
  clearWorkInProgress,
  loadWorkInProgress,
  saveWorkInProgress,
  type WorkInProgress,
} from '@/lib/content/work-in-progress';

const work: WorkInProgress = {
  ownerId: 'user-1',
  contentId: 'content_1_abc',
  title: 'Launch note',
  body: 'We are launching on Monday.',
  summary: '',
  platforms: [
    { slug: 'linkedin', enabled: true, hashtags: '#launch' },
    { slug: 'twitter', enabled: false, hashtags: '' },
  ],
  scheduleMode: 'schedule',
  scheduledTime: '2026-12-21T09:00',
  currentStep: 2,
  submission: {
    contentId: 'content_1_abc',
    jobIds: { linkedin: 'job-linkedin' },
    timeRequest: 'at:2026-12-21T09:00',
    scheduledTime: '2026-12-21T07:00:00.000Z',
  },
  savedAt: '2026-12-18T00:00:00.000Z',
};

describe('Create Content work in progress', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    sessionStorage.clear();
  });

  test('comes back whole after leaving the page, queued jobs and retry time included', () => {
    expect(saveWorkInProgress(work)).toBe(true);
    expect(loadWorkInProgress('user-1')).toEqual(work);
  });

  test("never gives one account's unsaved work to another account in the same tab", () => {
    saveWorkInProgress(work);

    expect(loadWorkInProgress('user-2')).toBeNull();
    expect(sessionStorage.getItem(WORK_IN_PROGRESS_KEY)).toBeNull();
    expect(loadWorkInProgress('user-1')).toBeNull();
  });

  test('is not kept without an account, and is gone once cleared', () => {
    expect(saveWorkInProgress({ ...work, ownerId: '' })).toBe(false);
    expect(loadWorkInProgress(null)).toBeNull();

    saveWorkInProgress(work);
    clearWorkInProgress();
    expect(loadWorkInProgress('user-1')).toBeNull();
  });

  test('ignores unreadable or incomplete saved work', () => {
    sessionStorage.setItem(WORK_IN_PROGRESS_KEY, '{not json');
    expect(loadWorkInProgress('user-1')).toBeNull();

    sessionStorage.setItem(WORK_IN_PROGRESS_KEY, JSON.stringify({ ownerId: 'user-1' }));
    expect(loadWorkInProgress('user-1')).toBeNull();

    sessionStorage.setItem(
      WORK_IN_PROGRESS_KEY,
      JSON.stringify({ ...work, currentStep: 9, scheduleMode: 'later', submission: 'x' })
    );
    expect(loadWorkInProgress('user-1')).toEqual(
      expect.objectContaining({ currentStep: 0, scheduleMode: 'now', submission: null })
    );
  });

  test('reports when the browser will not keep it', () => {
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    expect(saveWorkInProgress(work)).toBe(false);

    jest.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    expect(saveWorkInProgress(work)).toBe(false);
    expect(loadWorkInProgress('user-1')).toBeNull();
    expect(() => clearWorkInProgress()).not.toThrow();
  });
});
