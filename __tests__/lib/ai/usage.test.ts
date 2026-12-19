import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { createHash } from 'node:crypto';

const mockCount = jest.fn<(args: unknown) => Promise<number>>();
let mockPrisma: { auditLog: { count: (args: unknown) => Promise<number> } } | null = null;
const mockLog = jest.fn<(entry: Record<string, unknown>) => Promise<void>>();

jest.mock('../../../lib/db/prisma', () => ({
  get prisma() {
    return mockPrisma;
  },
}));
jest.mock('../../../app/api/_utils/audit', () => ({
  logToAuditTrail: (entry: Record<string, unknown>) => mockLog(entry),
}));

// Required after jest.mock so usage sees the mocked prisma and audit modules.
const {
  AI_ASSIST_AUDIT_ACTION,
  countAssistsToday,
  dailyAssistLimit,
  recordAssist,
  sha256,
  startOfUtcDay,
} = require('../../../lib/ai/usage') as typeof import('../../../lib/ai/usage');

describe('AI usage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma = { auditLog: { count: args => mockCount(args) } };
    delete process.env.AI_ASSIST_DAILY_LIMIT;
  });
  afterEach(() => {
    jest.useRealTimers();
    delete process.env.AI_ASSIST_DAILY_LIMIT;
  });

  describe('dailyAssistLimit', () => {
    test('defaults to 50', () => {
      expect(dailyAssistLimit()).toBe(50);
    });
    test('uses a positive integer from the environment', () => {
      process.env.AI_ASSIST_DAILY_LIMIT = '7';
      expect(dailyAssistLimit()).toBe(7);
    });
    test.each(['abc', '', '0', '-3', 'NaN'])('ignores %p', value => {
      process.env.AI_ASSIST_DAILY_LIMIT = value;
      expect(dailyAssistLimit()).toBe(50);
    });
  });

  test('sha256 is the hex digest', () => {
    expect(sha256('abc')).toBe(createHash('sha256').update('abc').digest('hex'));
    expect(sha256('abc')).toHaveLength(64);
  });

  describe('startOfUtcDay', () => {
    test('is midnight UTC of the given instant', () => {
      expect(startOfUtcDay(new Date('2026-12-18T23:59:59.999Z')).toISOString()).toBe(
        '2026-12-18T00:00:00.000Z'
      );
      expect(startOfUtcDay(new Date('2026-12-18T00:00:00.000Z')).toISOString()).toBe(
        '2026-12-18T00:00:00.000Z'
      );
    });
    test('defaults to now', () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-03-05T10:20:30Z'));
      expect(startOfUtcDay().toISOString()).toBe('2026-03-05T00:00:00.000Z');
    });
  });

  describe('countAssistsToday', () => {
    test('counts AI_ASSIST rows for this member since UTC midnight', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-12-18T15:00:00Z'));
      mockCount.mockResolvedValue(4);
      expect(await countAssistsToday('user-1')).toBe(4);
      expect(mockCount).toHaveBeenCalledWith({
        where: {
          userId: 'user-1',
          action: 'AI_ASSIST',
          createdAt: { gte: new Date('2026-12-18T00:00:00.000Z') },
        },
      });
    });
    test('null when prisma is unavailable', async () => {
      mockPrisma = null;
      expect(await countAssistsToday('user-1')).toBeNull();
    });
    test('null when the query throws', async () => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      mockCount.mockRejectedValue(new Error('db down'));
      expect(await countAssistsToday('user-1')).toBeNull();
      warn.mockRestore();
    });
  });

  describe('recordAssist', () => {
    test('stores operation, model and hashes only, never the text', async () => {
      const input = '<text>\nsecret draft\n</text>';
      const evidence = {
        operation: 'improve-draft',
        model: 'premium',
        inputHash: sha256(input),
        outputHash: sha256('better'),
      };
      await recordAssist('user-1', evidence);
      expect(mockLog).toHaveBeenCalledTimes(1);
      const entry = mockLog.mock.calls[0][0];
      expect(entry).toMatchObject({
        action: AI_ASSIST_AUDIT_ACTION,
        user: 'user-1',
        path: '/api/ai/assist',
        method: 'POST',
        body: evidence,
        result: 'success',
        statusCode: 200,
      });
      const serialised = JSON.stringify(entry);
      expect(serialised).not.toContain('secret draft');
      expect(serialised).not.toContain('better');
    });
  });
});
