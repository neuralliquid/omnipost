/**
 * Per-member AI usage: a daily cap and the audit record.
 *
 * The Sluice key has one shared budget, and the route's rate limit is keyed by IP, so neither stops
 * a single member from spending the week's budget. Both the cap and the audit trail read the same
 * `AuditLog` rows (action AI_ASSIST), so the count is correct across app instances and the member's
 * usage is on record. Rows hold the operation, model and SHA-256 hashes of the input and output,
 * never the member's text.
 */

import { createHash } from 'node:crypto';
import { logToAuditTrail } from '@/app/api/_utils/audit';

export const AI_ASSIST_AUDIT_ACTION = 'AI_ASSIST';
const DEFAULT_DAILY_LIMIT = 50;

export function dailyAssistLimit(): number {
  const configured = Number.parseInt(process.env.AI_ASSIST_DAILY_LIMIT ?? '', 10);
  return Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_DAILY_LIMIT;
}

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Midnight UTC today: when the daily count starts over. */
export function startOfUtcDay(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/**
 * How many AI suggestions this member has had today, or null if that could not be counted.
 * The caller decides what null means; the route allows the request and says so in the log.
 */
export async function countAssistsToday(userId: string): Promise<number | null> {
  try {
    const { prisma } = await import('@/lib/db/prisma');
    if (!prisma) return null;
    return await prisma.auditLog.count({
      where: {
        userId,
        action: AI_ASSIST_AUDIT_ACTION,
        createdAt: { gte: startOfUtcDay() },
      },
    });
  } catch (error) {
    console.warn(
      '[AI] could not count today’s AI usage',
      error instanceof Error ? error.message : ''
    );
    return null;
  }
}

export interface AssistEvidence {
  readonly operation: string;
  readonly model: string;
  readonly inputHash: string;
  readonly outputHash: string;
}

/** Records one successful suggestion. Hashes only: the text itself is never stored. */
export async function recordAssist(userId: string, evidence: AssistEvidence): Promise<void> {
  await logToAuditTrail({
    action: AI_ASSIST_AUDIT_ACTION,
    user: userId,
    timestamp: new Date().toISOString(),
    path: '/api/ai/assist',
    method: 'POST',
    body: { ...evidence },
    result: 'success',
    statusCode: 200,
  });
}
