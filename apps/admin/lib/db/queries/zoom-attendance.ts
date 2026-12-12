import 'server-only';

import {
  db,
  batchLiveSessions,
  liveAttendance,
  liveSessionOccurrences,
  liveSessionRegistrants,
  liveSessionZoomSeries,
  liveUnmatchedParticipants,
  students
} from '@rms/db';
import { and, asc, eq, gte, inArray, lte, ne, sql } from 'drizzle-orm';
import { statusFromMinutes } from '@rms/academic/live-attendance';
import type { AttendanceStatus, ComputedAttendance, TicketAtClass, UnmatchedParticipant } from '@rms/academic/live-attendance';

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

/** True for an attendance row that an admin added an unmatched participant to (its minutes include theirs). */
const KEEP_ASSIGNED_MINUTES = sql`exists (select 1 from ${liveUnmatchedParticipants} where ${liveUnmatchedParticipants.occurrenceId} = ${liveAttendance.occurrenceId} and ${liveUnmatchedParticipants.assignedStudentId} = ${liveAttendance.studentId} and ${liveUnmatchedParticipants.status} = 'assigned')`;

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
   * and times are refreshed, except on a row an admin added an unmatched participant's minutes to (kept whole).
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
          minutesAttended: sql`case when ${KEEP_ASSIGNED_MINUTES} then ${liveAttendance.minutesAttended} else excluded.minutes_attended end`,
          firstJoinAt: sql`case when ${KEEP_ASSIGNED_MINUTES} then ${liveAttendance.firstJoinAt} else excluded.first_join_at end`,
          lastLeaveAt: sql`case when ${KEEP_ASSIGNED_MINUTES} then ${liveAttendance.lastLeaveAt} else excluded.last_leave_at end`,
          status: sql`case when ${liveAttendance.source} = 'manual' then ${liveAttendance.status} else excluded.status end`,
          source: sql`case when ${liveAttendance.source} = 'manual' then ${liveAttendance.source} else excluded.source end`,
          updatedAt: sql`now()`
        }
      });
  },

  /**
   * Lists the people who matched no registration (plan D-9). A person an admin already assigned or ignored keeps that
   * decision; only a pending entry's minutes and times are refreshed.
   */
  async saveUnmatchedParticipants(
    occurrenceId: string,
    people: readonly UnmatchedParticipant[],
    source: 'zoom' | 'csv'
  ): Promise<void> {
    if (people.length === 0) return;
    await db
      .insert(liveUnmatchedParticipants)
      .values(
        people.map((p) => ({
          occurrenceId,
          participantKey: p.key,
          displayName: p.displayName,
          email: p.email,
          minutes: p.minutes,
          firstJoinAt: p.firstJoinAt,
          lastLeaveAt: p.lastLeaveAt,
          source
        }))
      )
      .onConflictDoUpdate({
        target: [liveUnmatchedParticipants.occurrenceId, liveUnmatchedParticipants.participantKey],
        set: {
          minutes: sql`case when ${liveUnmatchedParticipants.status} = 'pending' then excluded.minutes else ${liveUnmatchedParticipants.minutes} end`,
          firstJoinAt: sql`case when ${liveUnmatchedParticipants.status} = 'pending' then excluded.first_join_at else ${liveUnmatchedParticipants.firstJoinAt} end`,
          lastLeaveAt: sql`case when ${liveUnmatchedParticipants.status} = 'pending' then excluded.last_leave_at else ${liveUnmatchedParticipants.lastLeaveAt} end`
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

// ---------------------------------------------------------------------------------------------------------------
// Unmatched participants (plan D-9): listed per class for an admin to assign to a student or ignore
// ---------------------------------------------------------------------------------------------------------------

export interface UnmatchedParticipantRow {
  id: string;
  displayName: string;
  email: string | null;
  minutes: number;
  firstJoinAt: Date | null;
  lastLeaveAt: Date | null;
  source: string;
  status: 'pending' | 'assigned' | 'ignored';
  assignedStudentName: string | null;
}

/** The unmatched people of one class of the batch's session, pending first. */
export async function listUnmatchedParticipants(batchId: string, sessionId: string, occurrenceId: string): Promise<UnmatchedParticipantRow[]> {
  if (!process.env.POSTGRES_URL) return [];
  const rows = await db
    .select({
      id: liveUnmatchedParticipants.id,
      displayName: liveUnmatchedParticipants.displayName,
      email: liveUnmatchedParticipants.email,
      minutes: liveUnmatchedParticipants.minutes,
      firstJoinAt: liveUnmatchedParticipants.firstJoinAt,
      lastLeaveAt: liveUnmatchedParticipants.lastLeaveAt,
      source: liveUnmatchedParticipants.source,
      status: liveUnmatchedParticipants.status,
      assignedStudentName: students.fullName
    })
    .from(liveUnmatchedParticipants)
    .innerJoin(liveSessionOccurrences, eq(liveSessionOccurrences.id, liveUnmatchedParticipants.occurrenceId))
    .innerJoin(batchLiveSessions, eq(batchLiveSessions.id, liveSessionOccurrences.liveSessionId))
    .leftJoin(students, eq(students.id, liveUnmatchedParticipants.assignedStudentId))
    .where(
      and(
        eq(liveUnmatchedParticipants.occurrenceId, occurrenceId),
        eq(liveSessionOccurrences.liveSessionId, sessionId),
        eq(batchLiveSessions.batchId, batchId)
      )
    )
    .orderBy(
      sql`case ${liveUnmatchedParticipants.status} when 'pending' then 0 when 'assigned' then 1 else 2 end`,
      sql`${liveUnmatchedParticipants.minutes} desc`,
      asc(liveUnmatchedParticipants.displayName)
    );
  return rows.map((r) => ({ ...r, status: r.status as UnmatchedParticipantRow['status'] }));
}

/** Pending unmatched people per class of a session, for the class list. */
export async function countPendingUnmatched(sessionId: string): Promise<Map<string, number>> {
  if (!process.env.POSTGRES_URL) return new Map();
  const rows = await db
    .select({ occurrenceId: liveUnmatchedParticipants.occurrenceId, count: sql<number>`count(*)::int` })
    .from(liveUnmatchedParticipants)
    .innerJoin(liveSessionOccurrences, eq(liveSessionOccurrences.id, liveUnmatchedParticipants.occurrenceId))
    .where(and(eq(liveSessionOccurrences.liveSessionId, sessionId), eq(liveUnmatchedParticipants.status, 'pending')))
    .groupBy(liveUnmatchedParticipants.occurrenceId);
  return new Map(rows.map((r) => [r.occurrenceId, r.count]));
}

export type UnmatchedDecision = { kind: 'assign'; studentId: number } | { kind: 'ignore' } | { kind: 'restore' };
export type UnmatchedResult = { ok: true; status?: AttendanceStatus } | { ok: false; code: 'not_found' | 'already_resolved' | 'student_not_in_class' };

/**
 * Applies an admin's decision on one unmatched person of one class. Assigning adds the person's minutes to the
 * student's record (capped at the class length), recomputes the status at the class's threshold and marks it as set
 * by hand, so a later Zoom fetch keeps it. Only a pending entry can be assigned or ignored; only an ignored one
 * restored. The entry is claimed first, so a double click cannot add the minutes twice.
 */
export async function resolveUnmatchedParticipant(
  batchId: string,
  sessionId: string,
  occurrenceId: string,
  unmatchedId: string,
  decision: UnmatchedDecision,
  userId: string
): Promise<UnmatchedResult> {
  const [entry] = await db
    .select({
      status: liveUnmatchedParticipants.status,
      displayName: liveUnmatchedParticipants.displayName,
      minutes: liveUnmatchedParticipants.minutes,
      firstJoinAt: liveUnmatchedParticipants.firstJoinAt,
      lastLeaveAt: liveUnmatchedParticipants.lastLeaveAt,
      durationMinutes: batchLiveSessions.durationMinutes,
      threshold: sql<number>`coalesce(${liveSessionOccurrences.thresholdPercent}, ${batchLiveSessions.attendanceThresholdPercent})`
    })
    .from(liveUnmatchedParticipants)
    .innerJoin(liveSessionOccurrences, eq(liveSessionOccurrences.id, liveUnmatchedParticipants.occurrenceId))
    .innerJoin(batchLiveSessions, eq(batchLiveSessions.id, liveSessionOccurrences.liveSessionId))
    .where(
      and(
        eq(liveUnmatchedParticipants.id, unmatchedId),
        eq(liveUnmatchedParticipants.occurrenceId, occurrenceId),
        eq(liveSessionOccurrences.liveSessionId, sessionId),
        eq(batchLiveSessions.batchId, batchId)
      )
    )
    .limit(1);
  if (!entry) return { ok: false, code: 'not_found' };

  if (decision.kind === 'restore') {
    const rows = await db
      .update(liveUnmatchedParticipants)
      .set({ status: 'pending', resolvedByUserId: null, resolvedAt: null })
      .where(and(eq(liveUnmatchedParticipants.id, unmatchedId), eq(liveUnmatchedParticipants.status, 'ignored')))
      .returning({ id: liveUnmatchedParticipants.id });
    return rows.length ? { ok: true } : { ok: false, code: 'already_resolved' };
  }
  if (entry.status !== 'pending') return { ok: false, code: 'already_resolved' };

  if (decision.kind === 'ignore') {
    const rows = await db
      .update(liveUnmatchedParticipants)
      .set({ status: 'ignored', resolvedByUserId: userId, resolvedAt: new Date() })
      .where(and(eq(liveUnmatchedParticipants.id, unmatchedId), eq(liveUnmatchedParticipants.status, 'pending')))
      .returning({ id: liveUnmatchedParticipants.id });
    return rows.length ? { ok: true } : { ok: false, code: 'already_resolved' };
  }

  const [record] = await db
    .select({
      minutesAttended: liveAttendance.minutesAttended,
      firstJoinAt: liveAttendance.firstJoinAt,
      lastLeaveAt: liveAttendance.lastLeaveAt
    })
    .from(liveAttendance)
    .where(
      and(
        eq(liveAttendance.occurrenceId, occurrenceId),
        eq(liveAttendance.studentId, decision.studentId),
        eq(liveAttendance.batchId, batchId)
      )
    )
    .limit(1);
  if (!record) return { ok: false, code: 'student_not_in_class' };

  const claimed = await db
    .update(liveUnmatchedParticipants)
    .set({ status: 'assigned', assignedStudentId: decision.studentId, resolvedByUserId: userId, resolvedAt: new Date() })
    .where(and(eq(liveUnmatchedParticipants.id, unmatchedId), eq(liveUnmatchedParticipants.status, 'pending')))
    .returning({ id: liveUnmatchedParticipants.id });
  if (claimed.length === 0) return { ok: false, code: 'already_resolved' };

  const minutes = Math.min(entry.durationMinutes, record.minutesAttended + entry.minutes);
  const status = statusFromMinutes(minutes, entry.durationMinutes, entry.threshold);
  const earliest = [record.firstJoinAt, entry.firstJoinAt].filter((d): d is Date => d !== null);
  const latest = [record.lastLeaveAt, entry.lastLeaveAt].filter((d): d is Date => d !== null);
  await db
    .update(liveAttendance)
    .set({
      minutesAttended: minutes,
      firstJoinAt: earliest.length ? new Date(Math.min(...earliest.map((d) => d.getTime()))) : null,
      lastLeaveAt: latest.length ? new Date(Math.max(...latest.map((d) => d.getTime()))) : null,
      status,
      source: 'manual',
      overrideReason: `Joined Zoom as “${entry.displayName.slice(0, 120)}” (matched by an admin)`,
      overriddenByUserId: userId,
      updatedAt: new Date()
    })
    .where(
      and(
        eq(liveAttendance.occurrenceId, occurrenceId),
        eq(liveAttendance.studentId, decision.studentId),
        eq(liveAttendance.batchId, batchId)
      )
    );
  return { ok: true, status };
}
