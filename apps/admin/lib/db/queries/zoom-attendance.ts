import 'server-only';

import {
  db,
  batchLiveSessions,
  liveAttendance,
  liveSessionOccurrences,
  liveSessionRegistrants,
  liveSessionZoomSeries,
  students
} from '@rms/db';
import { and, asc, eq, gte, inArray, lte, ne, sql } from 'drizzle-orm';
import type { AttendanceStatus, ComputedAttendance, TicketAtClass } from '@rms/academic/live-attendance';

/**
 * Database side of live attendance (live-attendance plan, Phase 3). Zoom ids and join links never leave this file
 * towards a page: the read functions below return names, dates, minutes and statuses only.
 */

export interface OccurrenceContext {
  id: string;
  liveSessionId: string;
  batchId: string;
  seriesId: string;
  zoomMeetingId: string;
  classDate: string;
  status: string;
  /** Threshold stamped on the class when it was first synced; null until then. */
  occurrenceThreshold: number | null;
  startTime: string;
  durationMinutes: number;
  sessionThreshold: number;
  zoomHostUser: string | null;
}

export const zoomAttendanceStore = {
  /** Held-or-pending classes in the look-back window that still need attendance (status 'scheduled'). */
  async listUnsyncedOccurrences(fromDate: string, toDate: string, sessionId?: string): Promise<OccurrenceContext[]> {
    return selectContext().where(
      and(
        eq(liveSessionOccurrences.status, 'scheduled'),
        gte(liveSessionOccurrences.classDate, fromDate),
        lte(liveSessionOccurrences.classDate, toDate),
        eq(batchLiveSessions.deliveryMode, 'zoom_managed'),
        ne(liveSessionZoomSeries.status, 'deleted'),
        sessionId ? eq(liveSessionOccurrences.liveSessionId, sessionId) : undefined
      )
    ).orderBy(asc(liveSessionOccurrences.classDate));
  },

  async getOccurrenceContext(occurrenceId: string): Promise<OccurrenceContext | null> {
    const [row] = await selectContext().where(eq(liveSessionOccurrences.id, occurrenceId)).limit(1);
    return row ?? null;
  },

  async listSeriesTickets(seriesId: string): Promise<TicketAtClass[]> {
    const rows = await db
      .select({
        studentId: liveSessionRegistrants.studentId,
        batchId: liveSessionRegistrants.batchId,
        zoomRegistrantId: liveSessionRegistrants.zoomRegistrantId,
        status: liveSessionRegistrants.status,
        createdAt: liveSessionRegistrants.createdAt,
        cancelledAt: liveSessionRegistrants.cancelledAt
      })
      .from(liveSessionRegistrants)
      .where(eq(liveSessionRegistrants.seriesId, seriesId));
    return rows.map((r) => ({ ...r, status: r.status === 'cancelled' ? 'cancelled' : 'active' }));
  },

  /** Registrant id per registered email (lower-cased), for matching a Zoom CSV export, which has no registrant ids. */
  async listSeriesTicketEmails(seriesId: string): Promise<Array<{ zoomRegistrantId: string; email: string }>> {
    const rows = await db
      .select({ zoomRegistrantId: liveSessionRegistrants.zoomRegistrantId, email: students.email })
      .from(liveSessionRegistrants)
      .innerJoin(students, eq(students.id, liveSessionRegistrants.studentId))
      .where(eq(liveSessionRegistrants.seriesId, seriesId));
    return rows.map((r) => ({ zoomRegistrantId: r.zoomRegistrantId, email: r.email.trim().toLowerCase() }));
  },

  /**
   * Writes the computed rows. A row a person overrode keeps its status, source and reason; only the measured minutes
   * and times are refreshed.
   */
  async saveClassAttendance(occurrenceId: string, rows: readonly ComputedAttendance[], source: 'zoom' | 'csv'): Promise<void> {
    if (rows.length === 0) return;
    await db
      .insert(liveAttendance)
      .values(
        rows.map((r) => ({
          occurrenceId,
          studentId: r.studentId,
          batchId: r.batchId,
          minutesAttended: r.minutesAttended,
          firstJoinAt: r.firstJoinAt,
          lastLeaveAt: r.lastLeaveAt,
          status: r.status,
          source
        }))
      )
      .onConflictDoUpdate({
        target: [liveAttendance.occurrenceId, liveAttendance.studentId],
        set: {
          minutesAttended: sql`excluded.minutes_attended`,
          firstJoinAt: sql`excluded.first_join_at`,
          lastLeaveAt: sql`excluded.last_leave_at`,
          status: sql`case when ${liveAttendance.source} = 'manual' then ${liveAttendance.status} else excluded.status end`,
          source: sql`case when ${liveAttendance.source} = 'manual' then ${liveAttendance.source} else excluded.source end`,
          updatedAt: sql`now()`
        }
      });
  },

  async markOccurrence(
    occurrenceId: string,
    result: { status?: 'held' | 'no_data'; thresholdPercent?: number; syncError: string | null }
  ): Promise<void> {
    await db
      .update(liveSessionOccurrences)
      .set({
        ...(result.status ? { status: result.status } : {}),
        ...(result.thresholdPercent !== undefined ? { thresholdPercent: result.thresholdPercent } : {}),
        syncedAt: new Date(),
        syncError: result.syncError
      })
      .where(eq(liveSessionOccurrences.id, occurrenceId));
  }
};

export type ZoomAttendanceStore = typeof zoomAttendanceStore;

function selectContext() {
  return db
    .select({
      id: liveSessionOccurrences.id,
      liveSessionId: liveSessionOccurrences.liveSessionId,
      batchId: batchLiveSessions.batchId,
      seriesId: liveSessionOccurrences.seriesId,
      zoomMeetingId: liveSessionZoomSeries.zoomMeetingId,
      classDate: liveSessionOccurrences.classDate,
      status: liveSessionOccurrences.status,
      occurrenceThreshold: liveSessionOccurrences.thresholdPercent,
      startTime: batchLiveSessions.startTime,
      durationMinutes: batchLiveSessions.durationMinutes,
      sessionThreshold: batchLiveSessions.attendanceThresholdPercent,
      zoomHostUser: batchLiveSessions.zoomHostUser
    })
    .from(liveSessionOccurrences)
    .innerJoin(batchLiveSessions, eq(batchLiveSessions.id, liveSessionOccurrences.liveSessionId))
    .innerJoin(liveSessionZoomSeries, eq(liveSessionZoomSeries.id, liveSessionOccurrences.seriesId))
    .$dynamic();
}

// ---------------------------------------------------------------------------------------------------------------
// Reads for the admin attendance pages (no Zoom ids, no join links)
// ---------------------------------------------------------------------------------------------------------------

export interface ClassSummary {
  occurrenceId: string;
  classDate: string;
  status: string;
  thresholdPercent: number | null;
  syncError: string | null;
  syncedAt: Date | null;
  present: number;
  absent: number;
  excused: number;
}

export interface StudentAttendanceSummary {
  studentId: number;
  fullName: string;
  email: string;
  rollNumber: string | null;
  statuses: AttendanceStatus[];
}

/** Every class of a session up to `toDate`, with counts, and each student's statuses across those classes. */
export async function getSessionAttendance(
  batchId: string,
  sessionId: string,
  toDate: string
): Promise<{ classes: ClassSummary[]; students: StudentAttendanceSummary[] }> {
  if (!process.env.POSTGRES_URL) return { classes: [], students: [] };
  const [owned] = await db
    .select({ id: batchLiveSessions.id })
    .from(batchLiveSessions)
    .where(and(eq(batchLiveSessions.id, sessionId), eq(batchLiveSessions.batchId, batchId)))
    .limit(1);
  if (!owned) return { classes: [], students: [] };

  const [occurrences, rows] = await Promise.all([
    db
      .select({
        occurrenceId: liveSessionOccurrences.id,
        classDate: liveSessionOccurrences.classDate,
        status: liveSessionOccurrences.status,
        thresholdPercent: liveSessionOccurrences.thresholdPercent,
        syncError: liveSessionOccurrences.syncError,
        syncedAt: liveSessionOccurrences.syncedAt
      })
      .from(liveSessionOccurrences)
      .where(and(eq(liveSessionOccurrences.liveSessionId, sessionId), lte(liveSessionOccurrences.classDate, toDate)))
      .orderBy(asc(liveSessionOccurrences.classDate)),
    db
      .select({
        occurrenceId: liveAttendance.occurrenceId,
        studentId: liveAttendance.studentId,
        status: liveAttendance.status,
        fullName: students.fullName,
        email: students.email,
        rollNumber: students.collegeRollNumber
      })
      .from(liveAttendance)
      .innerJoin(liveSessionOccurrences, eq(liveSessionOccurrences.id, liveAttendance.occurrenceId))
      .innerJoin(students, eq(students.id, liveAttendance.studentId))
      .where(and(eq(liveSessionOccurrences.liveSessionId, sessionId), eq(liveAttendance.batchId, batchId)))
  ]);

  const counts = new Map<string, { present: number; absent: number; excused: number }>();
  const byStudent = new Map<number, StudentAttendanceSummary>();
  for (const r of rows) {
    const status = r.status as AttendanceStatus;
    const c = counts.get(r.occurrenceId) ?? { present: 0, absent: 0, excused: 0 };
    c[status] += 1;
    counts.set(r.occurrenceId, c);
    const s = byStudent.get(r.studentId) ?? { studentId: r.studentId, fullName: r.fullName, email: r.email, rollNumber: r.rollNumber, statuses: [] };
    s.statuses.push(status);
    byStudent.set(r.studentId, s);
  }
  return {
    classes: occurrences.map((o) => ({ ...o, ...(counts.get(o.occurrenceId) ?? { present: 0, absent: 0, excused: 0 }) })),
    students: [...byStudent.values()].sort((a, b) => a.fullName.localeCompare(b.fullName))
  };
}

export interface ClassAttendanceRow {
  attendanceId: string;
  studentId: number;
  fullName: string;
  email: string;
  rollNumber: string | null;
  minutesAttended: number;
  firstJoinAt: Date | null;
  lastLeaveAt: Date | null;
  status: AttendanceStatus;
  source: string;
  overrideReason: string | null;
}

export async function getClassAttendance(
  batchId: string,
  sessionId: string,
  occurrenceId: string
): Promise<{ classDate: string; status: string; thresholdPercent: number | null; syncError: string | null; rows: ClassAttendanceRow[] } | null> {
  if (!process.env.POSTGRES_URL) return null;
  const [occurrence] = await db
    .select({
      classDate: liveSessionOccurrences.classDate,
      status: liveSessionOccurrences.status,
      thresholdPercent: liveSessionOccurrences.thresholdPercent,
      syncError: liveSessionOccurrences.syncError
    })
    .from(liveSessionOccurrences)
    .innerJoin(batchLiveSessions, eq(batchLiveSessions.id, liveSessionOccurrences.liveSessionId))
    .where(
      and(
        eq(liveSessionOccurrences.id, occurrenceId),
        eq(liveSessionOccurrences.liveSessionId, sessionId),
        eq(batchLiveSessions.batchId, batchId)
      )
    )
    .limit(1);
  if (!occurrence) return null;
  const rows = await db
    .select({
      attendanceId: liveAttendance.id,
      studentId: liveAttendance.studentId,
      fullName: students.fullName,
      email: students.email,
      rollNumber: students.collegeRollNumber,
      minutesAttended: liveAttendance.minutesAttended,
      firstJoinAt: liveAttendance.firstJoinAt,
      lastLeaveAt: liveAttendance.lastLeaveAt,
      status: liveAttendance.status,
      source: liveAttendance.source,
      overrideReason: liveAttendance.overrideReason
    })
    .from(liveAttendance)
    .innerJoin(students, eq(students.id, liveAttendance.studentId))
    .where(and(eq(liveAttendance.occurrenceId, occurrenceId), eq(liveAttendance.batchId, batchId)))
    .orderBy(asc(students.fullName));
  return { ...occurrence, rows: rows.map((r) => ({ ...r, status: r.status as AttendanceStatus })) };
}

/** Manual override of one student's status for one class, with the reason and who did it. */
export async function overrideAttendance(
  batchId: string,
  occurrenceId: string,
  studentId: number,
  status: AttendanceStatus,
  reason: string,
  userId: string
): Promise<boolean> {
  const rows = await db
    .update(liveAttendance)
    .set({ status, source: 'manual', overrideReason: reason, overriddenByUserId: userId, updatedAt: new Date() })
    .where(
      and(eq(liveAttendance.occurrenceId, occurrenceId), eq(liveAttendance.studentId, studentId), eq(liveAttendance.batchId, batchId))
    )
    .returning({ id: liveAttendance.id });
  return rows.length > 0;
}

/**
 * "Also apply to past classes": stamps the new threshold on every held class of the session and recalculates the
 * status of rows nobody overrode (minutes are stored, so no Zoom call is needed).
 */
export async function reapplyThreshold(sessionId: string, thresholdPercent: number, durationMinutes: number): Promise<number> {
  const held = await db
    .update(liveSessionOccurrences)
    .set({ thresholdPercent })
    .where(and(eq(liveSessionOccurrences.liveSessionId, sessionId), eq(liveSessionOccurrences.status, 'held')))
    .returning({ id: liveSessionOccurrences.id });
  if (held.length === 0) return 0;
  const updated = await db
    .update(liveAttendance)
    .set({
      status: sql`case when ${liveAttendance.minutesAttended} * 100 >= ${thresholdPercent}::int * ${durationMinutes}::int then 'present' else 'absent' end`,
      updatedAt: new Date()
    })
    .where(
      and(
        inArray(
          liveAttendance.occurrenceId,
          held.map((h) => h.id)
        ),
        ne(liveAttendance.source, 'manual')
      )
    )
    .returning({ id: liveAttendance.id });
  return updated.length;
}

export interface AttendanceExportRow {
  classDate: string;
  fullName: string;
  email: string;
  rollNumber: string | null;
  minutesAttended: number;
  status: string;
  source: string;
  overrideReason: string | null;
}

export async function listAttendanceForExport(batchId: string, sessionId: string): Promise<AttendanceExportRow[]> {
  if (!process.env.POSTGRES_URL) return [];
  return db
    .select({
      classDate: liveSessionOccurrences.classDate,
      fullName: students.fullName,
      email: students.email,
      rollNumber: students.collegeRollNumber,
      minutesAttended: liveAttendance.minutesAttended,
      status: liveAttendance.status,
      source: liveAttendance.source,
      overrideReason: liveAttendance.overrideReason
    })
    .from(liveAttendance)
    .innerJoin(liveSessionOccurrences, eq(liveSessionOccurrences.id, liveAttendance.occurrenceId))
    .innerJoin(batchLiveSessions, eq(batchLiveSessions.id, liveSessionOccurrences.liveSessionId))
    .innerJoin(students, eq(students.id, liveAttendance.studentId))
    .where(and(eq(liveSessionOccurrences.liveSessionId, sessionId), eq(batchLiveSessions.batchId, batchId), eq(liveAttendance.batchId, batchId)))
    .orderBy(asc(liveSessionOccurrences.classDate), asc(students.fullName));
}
