import 'server-only';

import {
  db,
  batchLiveSessions,
  liveSessionOccurrences,
  liveSessionRegistrants,
  liveSessionZoomSeries
} from '@rms/db';
import { and, asc, eq, gte, inArray } from 'drizzle-orm';

export type LiveDeliveryMode = 'manual_link' | 'zoom_managed';

export interface StudentLiveSession {
  id: string;
  title: string;
  description: string | null;
  /** The shared link of a pasted-link session; always null for a Zoom-managed one (students join through /live/join). */
  meetingUrl: string | null;
  deliveryMode: LiveDeliveryMode;
  joiningInstructions: string | null;
  recurrenceDays: number[];
  startTime: string;
  durationMinutes: number;
  startsOn: string | null;
  endsOn: string | null;
}

/**
 * Published live sessions of a batch (tutor plan WS-8). Callers must check the student's batch entitlement first
 * (assertBatchEntitlement); drafts are never returned. A Zoom-managed session never carries a link here: each student
 * has a personal Zoom link, reached only through the signed-in join route.
 */
export async function getPublishedLiveSessions(batchId: string): Promise<StudentLiveSession[]> {
  if (!batchId || !process.env.POSTGRES_URL) return [];
  const rows = await db
    .select({
      id: batchLiveSessions.id,
      title: batchLiveSessions.title,
      description: batchLiveSessions.description,
      meetingUrl: batchLiveSessions.meetingUrl,
      deliveryMode: batchLiveSessions.deliveryMode,
      joiningInstructions: batchLiveSessions.joiningInstructions,
      recurrenceDays: batchLiveSessions.recurrenceDays,
      startTime: batchLiveSessions.startTime,
      durationMinutes: batchLiveSessions.durationMinutes,
      startsOn: batchLiveSessions.startsOn,
      endsOn: batchLiveSessions.endsOn
    })
    .from(batchLiveSessions)
    .where(and(eq(batchLiveSessions.batchId, batchId), eq(batchLiveSessions.isPublished, true)))
    .orderBy(asc(batchLiveSessions.sortOrder), asc(batchLiveSessions.createdAt));
  return rows.map((r) => {
    const deliveryMode: LiveDeliveryMode = r.deliveryMode === 'zoom_managed' ? 'zoom_managed' : 'manual_link';
    return { ...r, deliveryMode, meetingUrl: deliveryMode === 'manual_link' ? r.meetingUrl : null };
  });
}

export interface ZoomSessionStudentState {
  /** The student holds an active ticket in a series that has not finished, so the join route can forward them. */
  registered: boolean;
  /** Class dates (IST) an admin cancelled. */
  cancelledDates: string[];
}

/**
 * Per Zoom-managed session: is this student registered yet, and which dates are cancelled. Never returns a join link
 * (those stay on the server, see live-join.ts).
 */
export async function getZoomSessionStates(
  studentId: number,
  sessionIds: readonly string[],
  today: string
): Promise<Map<string, ZoomSessionStudentState>> {
  const states = new Map<string, ZoomSessionStudentState>(sessionIds.map((id) => [id, { registered: false, cancelledDates: [] }]));
  if (!studentId || sessionIds.length === 0 || !process.env.POSTGRES_URL) return states;
  const ids = [...sessionIds];
  const [tickets, cancelled] = await Promise.all([
    db
      .selectDistinct({ sessionId: liveSessionZoomSeries.liveSessionId })
      .from(liveSessionRegistrants)
      .innerJoin(liveSessionZoomSeries, eq(liveSessionZoomSeries.id, liveSessionRegistrants.seriesId))
      .where(
        and(
          inArray(liveSessionZoomSeries.liveSessionId, ids),
          eq(liveSessionZoomSeries.status, 'active'),
          gte(liveSessionZoomSeries.lastDate, today),
          eq(liveSessionRegistrants.studentId, studentId),
          eq(liveSessionRegistrants.status, 'active')
        )
      ),
    db
      .select({ sessionId: liveSessionOccurrences.liveSessionId, classDate: liveSessionOccurrences.classDate })
      .from(liveSessionOccurrences)
      .where(and(inArray(liveSessionOccurrences.liveSessionId, ids), eq(liveSessionOccurrences.status, 'cancelled')))
      .orderBy(asc(liveSessionOccurrences.classDate))
  ]);
  for (const t of tickets) {
    const state = states.get(t.sessionId);
    if (state) state.registered = true;
  }
  for (const c of cancelled) states.get(c.sessionId)?.cancelledDates.push(c.classDate);
  return states;
}
