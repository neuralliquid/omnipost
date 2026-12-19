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
 * Suggestions this instance served but could not persist (database down or refusing the write).
 * Without this the daily cap would stop advancing exactly when the audit store is unhealthy.
 * Lost on restart; the gateway budget stays the hard stop.
 */
const unrecorded = new Map<string, { day: number; count: number }>();

function unrecordedToday(userId: string): number {
  const entry = unrecorded.get(userId);
  return entry && entry.day === startOfUtcDay().getTime() ? entry.count : 0;
}

function rememberUnrecorded(userId: string): void {
  const day = startOfUtcDay().getTime();
  // Drop other days' entries here so the map only ever holds members who failed to persist today.
  for (const [id, other] of unrecorded) {
    if (other.day !== day) unrecorded.delete(id);
  }
  const entry = unrecorded.get(userId);
  unrecorded.set(userId, { day, count: (entry?.count ?? 0) + 1 });
}

/**
 * How many AI suggestions this member has had today, or null if that could not be counted.
 * The caller decides what null means; the route allows the request and says so in the log.
 */
export async function countAssistsToday(userId: string): Promise<number | null> {
  try {
    const { prisma } = await import('@/lib/db/prisma');
    if (!prisma) return null;
    const recorded = await prisma.auditLog.count({
      where: {
        userId,
        action: AI_ASSIST_AUDIT_ACTION,
        createdAt: { gte: startOfUtcDay() },
      },
    });
    return recorded + unrecordedToday(userId);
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
  let persisted: boolean | void = false;
  try {
    persisted = await logToAuditTrail({
      action: AI_ASSIST_AUDIT_ACTION,
      user: userId,
      timestamp: new Date().toISOString(),
      path: '/api/ai/assist',
      method: 'POST',
      body: { ...evidence },
      result: 'success',
      statusCode: 200,
    });
  } catch {
    persisted = false;
  }
  // Only an explicit false: it means the row did not reach the database.
  if (persisted === false) rememberUnrecorded(userId);
}
