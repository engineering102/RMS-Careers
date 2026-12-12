import 'server-only';

import { db, batchLiveSessions } from '@rms/db';
import { and, asc, eq } from 'drizzle-orm';

export interface StudentLiveSession {
  id: string;
  title: string;
  description: string | null;
  meetingUrl: string;
  joiningInstructions: string | null;
  recurrenceDays: number[];
  startTime: string;
  durationMinutes: number;
  startsOn: string | null;
  endsOn: string | null;
}

/**
 * Published live sessions of a batch (tutor plan WS-8). Callers must check the student's batch entitlement first
 * (assertBatchEntitlement); drafts are never returned.
 * Only pasted-link sessions for now: Zoom-managed sessions have no shared link, and students reach them through a
 * personal join route that arrives in Phase 2 of the live-attendance plan.
 */
export async function getPublishedLiveSessions(batchId: string): Promise<StudentLiveSession[]> {
  if (!batchId || !process.env.POSTGRES_URL) return [];
  const rows = await db
    .select({
      id: batchLiveSessions.id,
      title: batchLiveSessions.title,
      description: batchLiveSessions.description,
      meetingUrl: batchLiveSessions.meetingUrl,
      joiningInstructions: batchLiveSessions.joiningInstructions,
      recurrenceDays: batchLiveSessions.recurrenceDays,
      startTime: batchLiveSessions.startTime,
      durationMinutes: batchLiveSessions.durationMinutes,
      startsOn: batchLiveSessions.startsOn,
      endsOn: batchLiveSessions.endsOn
    })
    .from(batchLiveSessions)
    .where(
      and(
        eq(batchLiveSessions.batchId, batchId),
        eq(batchLiveSessions.isPublished, true),
        eq(batchLiveSessions.deliveryMode, 'manual_link')
      )
    )
    .orderBy(asc(batchLiveSessions.sortOrder), asc(batchLiveSessions.createdAt));
  // bls_delivery_fields_chk guarantees a meeting_url on every manual_link session.
  return rows.map((r) => ({ ...r, meetingUrl: r.meetingUrl as string }));
}
