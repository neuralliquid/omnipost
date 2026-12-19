import { describe, expect, test } from '@jest/globals';
import { comingSoonFor } from '../../../lib/features/maturity';

describe('comingSoonFor', () => {
  test.each(['/tasks', '/automation'])('%s is marked coming soon with a reason', path => {
    const feature = comingSoonFor(path);
    expect(feature).toBeDefined();
    expect(feature?.label).toBeTruthy();
    expect(feature?.reason).toBeTruthy();
  });

  test('/dashboard is not marked', () => {
    expect(comingSoonFor('/dashboard')).toBeUndefined();
  });

  test('matches exactly: a parent path does not mark its children', () => {
    expect(comingSoonFor('/tasks/123')).toBeUndefined();
    expect(comingSoonFor('/automation/tools')).toBeUndefined();
    expect(comingSoonFor('/task')).toBeUndefined();
    expect(comingSoonFor('/tasks/')).toBeUndefined();
  });
});
