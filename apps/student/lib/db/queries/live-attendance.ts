import 'server-only';

import { db, batchLiveSessions, liveAttendance, liveSessionOccurrences, liveSessionRegistrants, liveSessionZoomSeries } from '@rms/db';
import { and, asc, eq, inArray, lte, min } from 'drizzle-orm';
import type { AttendanceStatus } from '@rms/academic/live-attendance';
import { buildStudentAttendance, type StudentAttendanceView } from '@/lib/live/student-attendance';

const EMPTY: StudentAttendanceView = { overall: { present: 0, absent: 0, excused: 0, percent: null }, sessions: [], classes: [] };

/**
 * The signed-in student's own attendance in one batch (live-attendance plan D-4): published Zoom-managed sessions only,
 * this student's rows only. Callers must check the batch entitlement first (assertBatchEntitlement). Never returns
 * other students' data, Zoom ids, join links or override reasons.
 */
export async function getStudentAttendance(studentId: number, batchId: string, now: Date, today: string): Promise<StudentAttendanceView> {
  if (!studentId || !batchId || !process.env.POSTGRES_URL) return EMPTY;

  const sessions = await db
    .select({
      id: batchLiveSessions.id,
      title: batchLiveSessions.title,
      startTime: batchLiveSessions.startTime,
      durationMinutes: batchLiveSessions.durationMinutes,
      attendanceThresholdPercent: batchLiveSessions.attendanceThresholdPercent
    })
    .from(batchLiveSessions)
    .where(
      and(
        eq(batchLiveSessions.batchId, batchId),
        eq(batchLiveSessions.isPublished, true),
        eq(batchLiveSessions.deliveryMode, 'zoom_managed')
      )
    )
    .orderBy(asc(batchLiveSessions.sortOrder), asc(batchLiveSessions.createdAt));
  if (sessions.length === 0) return EMPTY;
  const ids = sessions.map((s) => s.id);

  const [occurrences, rows, tickets] = await Promise.all([
    db
      .select({
        id: liveSessionOccurrences.id,
        sessionId: liveSessionOccurrences.liveSessionId,
        classDate: liveSessionOccurrences.classDate,
        status: liveSessionOccurrences.status,
        thresholdPercent: liveSessionOccurrences.thresholdPercent
      })
      .from(liveSessionOccurrences)
      .where(and(inArray(liveSessionOccurrences.liveSessionId, ids), lte(liveSessionOccurrences.classDate, today))),
    db
      .select({
        occurrenceId: liveAttendance.occurrenceId,
        status: liveAttendance.status,
        minutesAttended: liveAttendance.minutesAttended
      })
      .from(liveAttendance)
      .innerJoin(liveSessionOccurrences, eq(liveSessionOccurrences.id, liveAttendance.occurrenceId))
      .where(
        and(
          eq(liveAttendance.studentId, studentId),
          eq(liveAttendance.batchId, batchId),
          inArray(liveSessionOccurrences.liveSessionId, ids)
        )
      ),
    db
      .select({ sessionId: liveSessionZoomSeries.liveSessionId, since: min(liveSessionRegistrants.createdAt) })
      .from(liveSessionRegistrants)
      .innerJoin(liveSessionZoomSeries, eq(liveSessionZoomSeries.id, liveSessionRegistrants.seriesId))
      .where(
        and(
          inArray(liveSessionZoomSeries.liveSessionId, ids),
          eq(liveSessionRegistrants.studentId, studentId),
          eq(liveSessionRegistrants.batchId, batchId)
        )
      )
      .groupBy(liveSessionZoomSeries.liveSessionId)
  ]);

  const registeredSince = new Map<string, Date>();
  for (const t of tickets) if (t.since) registeredSince.set(t.sessionId, new Date(t.since));

  return buildStudentAttendance({
    sessions,
    occurrences,
    rows: rows.map((r) => ({ ...r, status: r.status as AttendanceStatus })),
    registeredSince,
    now
  });
}
