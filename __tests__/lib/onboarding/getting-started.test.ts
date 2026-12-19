import { describe, expect, test } from '@jest/globals';
import {
  computeGettingStarted,
  type GettingStartedFacts,
} from '../../../lib/onboarding/getting-started';

const NOTHING_DONE: GettingStartedFacts = {
  connectedPlatforms: 0,
  contentCount: 0,
  approvedContentCount: 0,
  campaignCount: 0,
  seriesCount: 0,
  aiAvailable: false,
  pendingAdminSteps: 0,
};

const ALL_DONE: GettingStartedFacts = {
  connectedPlatforms: 1,
  contentCount: 2,
  approvedContentCount: 1,
  campaignCount: 1,
  seriesCount: 1,
  aiAvailable: true,
  pendingAdminSteps: 0,
};

function statusOf(facts: GettingStartedFacts, id: string) {
  return computeGettingStarted(facts).items.find(item => item.id === id)?.status;
}

describe('computeGettingStarted', () => {
  test('marks exactly one item as next: the first incomplete required one', () => {
    const progress = computeGettingStarted(NOTHING_DONE);
    const next = progress.items.filter(item => item.status === 'next');
    expect(next.map(item => item.id)).toEqual(['connect']);
  });

  test('next moves on to the following required item as earlier ones finish', () => {
    const progress = computeGettingStarted({ ...NOTHING_DONE, connectedPlatforms: 1 });
    expect(progress.items.filter(item => item.status === 'next').map(i => i.id)).toEqual([
      'create',
    ]);
    expect(statusOf({ ...NOTHING_DONE, connectedPlatforms: 1 }, 'connect')).toBe('done');
  });

  test('the optional ai item is never next, even when everything else is done', () => {
    const progress = computeGettingStarted({ ...ALL_DONE, aiAvailable: false });
    expect(progress.items.some(item => item.status === 'next')).toBe(false);
    expect(progress.items.find(item => item.id === 'ai')?.status).toBe('todo');
  });

  test('ai is not next when it is the only thing left, nor when others are open', () => {
    expect(statusOf(NOTHING_DONE, 'ai')).toBe('todo');
  });

  test('a null fact is unknown, never done, and keeps the checklist open', () => {
    const facts = { ...ALL_DONE, contentCount: null };
    const progress = computeGettingStarted(facts);
    expect(progress.items.find(item => item.id === 'create')?.status).toBe('unknown');
    expect(progress.complete).toBe(false);
    expect(progress.doneCount).toBe(4);
  });

  test('an unknown item does not become next, so the next item is the first known incomplete', () => {
    const progress = computeGettingStarted({ ...NOTHING_DONE, connectedPlatforms: null });
    expect(progress.items.find(item => item.id === 'connect')?.status).toBe('unknown');
    expect(progress.items.find(item => item.id === 'create')?.status).toBe('next');
  });

  test('aiAvailable null is unknown', () => {
    expect(statusOf({ ...ALL_DONE, aiAvailable: null }, 'ai')).toBe('unknown');
  });

  test('complete only when all five required items are done', () => {
    const progress = computeGettingStarted(ALL_DONE);
    expect(progress.requiredCount).toBe(5);
    expect(progress.doneCount).toBe(5);
    expect(progress.complete).toBe(true);
    expect(computeGettingStarted({ ...ALL_DONE, seriesCount: 0 }).complete).toBe(false);
  });

  test('complete does not depend on the optional ai item', () => {
    expect(computeGettingStarted({ ...ALL_DONE, aiAvailable: false }).complete).toBe(true);
  });

  test('the connect note pluralises for one versus many pending admin steps', () => {
    const note = (count: number) =>
      computeGettingStarted({ ...NOTHING_DONE, pendingAdminSteps: count }).items.find(
        item => item.id === 'connect'
      )?.note;
    expect(note(0)).toBeUndefined();
    expect(note(1)).toMatch(/^1 setup step is waiting on an administrator/);
    expect(note(3)).toMatch(/^3 setup steps are waiting on an administrator/);
  });

  test('only the connect item carries a note', () => {
    const items = computeGettingStarted({ ...NOTHING_DONE, pendingAdminSteps: 2 }).items;
    expect(items.filter(item => item.note).map(item => item.id)).toEqual(['connect']);
  });
});
