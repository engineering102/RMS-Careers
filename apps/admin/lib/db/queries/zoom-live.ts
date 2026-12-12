import 'server-only';

import {
  db,
  batches,
  batchLiveSessions,
  enrollments,
  students,
  liveSessionZoomSeries,
  liveSessionOccurrences,
  liveSessionRegistrants
} from '@rms/db';
import { and, asc, desc, eq, gte, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm';
import type { EnrolledStudent, SeriesRegistration } from '@rms/academic/live-zoom';

/**
 * Database side of Zoom-managed live sessions (live-attendance plan, Phase 1). Used only by lib/zoom/live-sync.ts.
 * join_url values are read and written here but never returned to callers that render or log them.
 */

export interface ZoomSessionRow {
  id: string;
  batchId: string;
  title: string;
  zoomHostUser: string;
  recurrenceDays: number[];
  startTime: string;
  durationMinutes: number;
  startsOn: string | null;
  endsOn: string | null;
}

export interface SeriesRow {
  id: string;
  zoomMeetingId: string;
  firstDate: string;
  lastDate: string;
  status: string;
}

// Batches being prepared or running; completed and archived batches are read-only.
const SYNCED_BATCH_STATUSES = ['draft', 'active'];
const ENROLLED_STATUSES = ['active', 'confirmed'] as const;

export const zoomLiveStore = {
  async getSession(sessionId: string): Promise<ZoomSessionRow | null> {
    const [row] = await db
      .select({
        id: batchLiveSessions.id,
        batchId: batchLiveSessions.batchId,
        title: batchLiveSessions.title,
        zoomHostUser: batchLiveSessions.zoomHostUser,
        recurrenceDays: batchLiveSessions.recurrenceDays,
        startTime: batchLiveSessions.startTime,
        durationMinutes: batchLiveSessions.durationMinutes,
        startsOn: batchLiveSessions.startsOn,
        endsOn: batchLiveSessions.endsOn
      })
      .from(batchLiveSessions)
      .where(and(eq(batchLiveSessions.id, sessionId), eq(batchLiveSessions.deliveryMode, 'zoom_managed')))
      .limit(1);
    if (!row || !row.zoomHostUser) return null;
    return { ...row, zoomHostUser: row.zoomHostUser };
  },

  /** Zoom-managed sessions of batches still running, whose window has not ended. */
  async listSessionIdsToSync(today: string): Promise<string[]> {
    const rows = await db
      .select({ id: batchLiveSessions.id })
      .from(batchLiveSessions)
      .innerJoin(batches, eq(batches.id, batchLiveSessions.batchId))
      .where(
        and(
          eq(batchLiveSessions.deliveryMode, 'zoom_managed'),
          inArray(batches.status, SYNCED_BATCH_STATUSES),
          or(isNull(batchLiveSessions.endsOn), gte(batchLiveSessions.endsOn, today))
        )
      )
      // Least recently synced first (never-synced first of all), so a short budget still reaches every session.
      .orderBy(sql`${batchLiveSessions.zoomSyncedAt} asc nulls first`, asc(batchLiveSessions.createdAt));
    return rows.map((r) => r.id);
  },

  async listSeries(sessionId: string): Promise<SeriesRow[]> {
    return db
      .select({
        id: liveSessionZoomSeries.id,
        zoomMeetingId: liveSessionZoomSeries.zoomMeetingId,
        firstDate: liveSessionZoomSeries.firstDate,
        lastDate: liveSessionZoomSeries.lastDate,
        status: liveSessionZoomSeries.status
      })
      .from(liveSessionZoomSeries)
      .where(eq(liveSessionZoomSeries.liveSessionId, sessionId))
      .orderBy(desc(liveSessionZoomSeries.lastDate));
  },

  async markFinishedSeries(sessionId: string, today: string): Promise<void> {
    await db
      .update(liveSessionZoomSeries)
      .set({ status: 'finished' })
      .where(
        and(
          eq(liveSessionZoomSeries.liveSessionId, sessionId),
          eq(liveSessionZoomSeries.status, 'active'),
          lt(liveSessionZoomSeries.lastDate, today)
        )
      );
  },

  async insertSeries(
    sessionId: string,
    series: { zoomMeetingId: string; dates: string[]; occurrenceIds: Map<string, string> }
  ): Promise<string> {
    const [row] = await db
      .insert(liveSessionZoomSeries)
      .values({
        liveSessionId: sessionId,
        zoomMeetingId: series.zoomMeetingId,
        firstDate: series.dates[0],
        lastDate: series.dates[series.dates.length - 1],
        occurrenceCount: series.dates.length
      })
      .returning({ id: liveSessionZoomSeries.id });
    await db
      .insert(liveSessionOccurrences)
      .values(
        series.dates.map((classDate) => ({
          liveSessionId: sessionId,
          seriesId: row.id,
          classDate,
          zoomOccurrenceId: series.occurrenceIds.get(classDate) ?? null
        }))
      )
      .onConflictDoNothing({ target: [liveSessionOccurrences.liveSessionId, liveSessionOccurrences.classDate] });
    return row.id;
  },

  async markSeriesDeleted(seriesId: string): Promise<void> {
    await db.update(liveSessionZoomSeries).set({ status: 'deleted' }).where(eq(liveSessionZoomSeries.id, seriesId));
  },

  /** Students whose enrolment in the batch is active or confirmed. */
  async listEnrolledStudents(batchId: string): Promise<EnrolledStudent[]> {
    const rows = await db
      .selectDistinct({ studentId: students.id, email: students.email, fullName: students.fullName })
      .from(enrollments)
      .innerJoin(students, eq(students.id, enrollments.studentId))
      .where(and(eq(enrollments.batchId, batchId), inArray(enrollments.status, [...ENROLLED_STATUSES])));
    return rows;
  },

  async listRegistrations(seriesId: string): Promise<Array<SeriesRegistration & { zoomRegistrantId: string; email: string }>> {
    const rows = await db
      .select({
        studentId: liveSessionRegistrants.studentId,
        status: liveSessionRegistrants.status,
        zoomRegistrantId: liveSessionRegistrants.zoomRegistrantId,
        email: students.email
      })
      .from(liveSessionRegistrants)
      .innerJoin(students, eq(students.id, liveSessionRegistrants.studentId))
      .where(eq(liveSessionRegistrants.seriesId, seriesId));
    return rows.map((r) => ({ ...r, status: r.status === 'cancelled' ? 'cancelled' : 'active' }));
  },

  async saveRegistration(seriesId: string, batchId: string, studentId: number, zoomRegistrantId: string, joinUrl: string): Promise<void> {
    await db
      .insert(liveSessionRegistrants)
      .values({ seriesId, batchId, studentId, zoomRegistrantId, joinUrl })
      .onConflictDoUpdate({
        target: [liveSessionRegistrants.seriesId, liveSessionRegistrants.studentId],
        set: { zoomRegistrantId, joinUrl, status: 'active', cancelledAt: null }
      });
  },

  async markRegistrationCancelled(seriesId: string, studentId: number): Promise<void> {
    await db
      .update(liveSessionRegistrants)
      .set({ status: 'cancelled', cancelledAt: new Date() })
      .where(and(eq(liveSessionRegistrants.seriesId, seriesId), eq(liveSessionRegistrants.studentId, studentId)));
  },

  async getOccurrence(sessionId: string, classDate: string) {
    const [row] = await db
      .select({
        id: liveSessionOccurrences.id,
        status: liveSessionOccurrences.status,
        zoomOccurrenceId: liveSessionOccurrences.zoomOccurrenceId,
        zoomMeetingId: liveSessionZoomSeries.zoomMeetingId
      })
      .from(liveSessionOccurrences)
      .innerJoin(liveSessionZoomSeries, eq(liveSessionZoomSeries.id, liveSessionOccurrences.seriesId))
      .where(and(eq(liveSessionOccurrences.liveSessionId, sessionId), eq(liveSessionOccurrences.classDate, classDate)))
      .limit(1);
    return row ?? null;
  },

  async markOccurrenceCancelled(occurrenceId: string): Promise<void> {
    await db.update(liveSessionOccurrences).set({ status: 'cancelled' }).where(eq(liveSessionOccurrences.id, occurrenceId));
  },

  async recordSyncResult(sessionId: string, error: string | null): Promise<void> {
    await db
      .update(batchLiveSessions)
      .set({ zoomSyncError: error, zoomSyncedAt: new Date() })
      .where(eq(batchLiveSessions.id, sessionId));
  }
};

export type ZoomLiveStore = typeof zoomLiveStore;

export interface ZoomSessionStatus {
  sessionId: string;
  seriesCount: number;
  scheduledClasses: number;
  cancelledDates: string[];
  nextClassDates: string[];
  registeredStudents: number;
}

/** Read-only status for the admin page: counts and dates only (no join links, no Zoom ids). */
export async function getZoomSessionStatuses(sessionIds: string[], today: string): Promise<Map<string, ZoomSessionStatus>> {
  const result = new Map<string, ZoomSessionStatus>();
  if (sessionIds.length === 0 || !process.env.POSTGRES_URL) return result;
  const [seriesRows, occurrenceRows, registrantRows] = await Promise.all([
    db
      .select({ sessionId: liveSessionZoomSeries.liveSessionId, n: sql<number>`count(*)::int` })
      .from(liveSessionZoomSeries)
      .where(and(inArray(liveSessionZoomSeries.liveSessionId, sessionIds), ne(liveSessionZoomSeries.status, 'deleted')))
      .groupBy(liveSessionZoomSeries.liveSessionId),
    db
      .select({
        sessionId: liveSessionOccurrences.liveSessionId,
        classDate: liveSessionOccurrences.classDate,
        status: liveSessionOccurrences.status
      })
      .from(liveSessionOccurrences)
      .where(and(inArray(liveSessionOccurrences.liveSessionId, sessionIds), gte(liveSessionOccurrences.classDate, today)))
      .orderBy(asc(liveSessionOccurrences.classDate)),
    db
      .select({ sessionId: liveSessionZoomSeries.liveSessionId, n: sql<number>`count(distinct ${liveSessionRegistrants.studentId})::int` })
      .from(liveSessionRegistrants)
      .innerJoin(liveSessionZoomSeries, eq(liveSessionZoomSeries.id, liveSessionRegistrants.seriesId))
      .where(
        and(
          inArray(liveSessionZoomSeries.liveSessionId, sessionIds),
          eq(liveSessionZoomSeries.status, 'active'),
          eq(liveSessionRegistrants.status, 'active')
        )
      )
      .groupBy(liveSessionZoomSeries.liveSessionId)
  ]);
  for (const id of sessionIds) {
    const upcoming = occurrenceRows.filter((o) => o.sessionId === id);
    result.set(id, {
      sessionId: id,
      seriesCount: seriesRows.find((r) => r.sessionId === id)?.n ?? 0,
      scheduledClasses: upcoming.filter((o) => o.status === 'scheduled').length,
      cancelledDates: upcoming.filter((o) => o.status === 'cancelled').map((o) => o.classDate),
      nextClassDates: upcoming.filter((o) => o.status === 'scheduled').slice(0, 14).map((o) => o.classDate),
      registeredStudents: registrantRows.find((r) => r.sessionId === id)?.n ?? 0
    });
  }
  return result;
}
