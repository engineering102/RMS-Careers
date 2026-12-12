import 'server-only';

/**
 * Live attendance for a tutor's batches (live-attendance plan §7, Phase 3). Read-only views per session and per class,
 * plus the tutor's override with a reason (D-5). Tutors never fetch from Zoom: a class that has ended but has no
 * attendance yet shows as waiting until the admin job (or an admin) fetches it.
 *
 * Every function takes the scope first; a batch outside it returns nothing without touching the database. Student
 * fields are limited to what the roster already shows (name, roll number, email). No Zoom ids or join links.
 */
import { and, asc, eq, lte, sql } from 'drizzle-orm';
import { batchLiveSessions, liveAttendance, liveSessionOccurrences, students } from '@rms/db/schema';
import type { DbClient } from '@rms/db';
import { isBatchInScope, type AcademicScope } from '../scope';
import { validateOverrideReason, type AttendanceStatus } from '../live-attendance';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const validIds = (...ids: string[]) => ids.every((id) => UUID.test(id));

export interface TutorAttendanceSession {
  id: string;
  title: string;
  recurrenceDays: number[];
  startTime: string;
  durationMinutes: number;
  startsOn: string | null;
  endsOn: string | null;
  attendanceThresholdPercent: number;
}

export interface TutorClassSummary {
  occurrenceId: string;
  classDate: string;
  /** scheduled | cancelled | held | no_data */
  status: string;
  thresholdPercent: number | null;
  present: number;
  absent: number;
  excused: number;
}

export interface TutorStudentAttendance {
  studentId: number;
  fullName: string;
  email: string;
  rollNumber: string | null;
  statuses: AttendanceStatus[];
}

/** A Zoom-managed session of the batch, or null (wrong batch, out of scope, pasted-link session, unknown id). */
export async function getTutorAttendanceSession(
  client: DbClient,
  scope: AcademicScope,
  batchId: string,
  sessionId: string
): Promise<TutorAttendanceSession | null> {
  if (!isBatchInScope(scope, batchId) || !validIds(batchId, sessionId)) return null;
  const [row] = await client
    .select({
      id: batchLiveSessions.id,
      title: batchLiveSessions.title,
      recurrenceDays: batchLiveSessions.recurrenceDays,
      startTime: batchLiveSessions.startTime,
      durationMinutes: batchLiveSessions.durationMinutes,
      startsOn: batchLiveSessions.startsOn,
      endsOn: batchLiveSessions.endsOn,
      attendanceThresholdPercent: batchLiveSessions.attendanceThresholdPercent
    })
    .from(batchLiveSessions)
    .where(
      and(
        eq(batchLiveSessions.id, sessionId),
        eq(batchLiveSessions.batchId, batchId),
        eq(batchLiveSessions.deliveryMode, 'zoom_managed')
      )
    )
    .limit(1);
  return row ?? null;
}

/** Classes of the session up to `toDate` (IST date) with counts, and each student's statuses across them. */
export async function getTutorSessionAttendance(
  client: DbClient,
  scope: AcademicScope,
  batchId: string,
  sessionId: string,
  toDate: string
): Promise<{ classes: TutorClassSummary[]; students: TutorStudentAttendance[] }> {
  const empty = { classes: [], students: [] };
  if (!(await getTutorAttendanceSession(client, scope, batchId, sessionId))) return empty;

  const [occurrences, rows] = await Promise.all([
    client
      .select({
        occurrenceId: liveSessionOccurrences.id,
        classDate: liveSessionOccurrences.classDate,
        status: liveSessionOccurrences.status,
        thresholdPercent: liveSessionOccurrences.thresholdPercent
      })
      .from(liveSessionOccurrences)
      .where(and(eq(liveSessionOccurrences.liveSessionId, sessionId), lte(liveSessionOccurrences.classDate, toDate)))
      .orderBy(asc(liveSessionOccurrences.classDate)),
    client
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
  const byStudent = new Map<number, TutorStudentAttendance>();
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

export interface TutorClassRow {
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

export interface TutorClassAttendance {
  classDate: string;
  status: string;
  thresholdPercent: number | null;
  rows: TutorClassRow[];
}

async function classOfSession(client: DbClient, batchId: string, sessionId: string, occurrenceId: string) {
  const [occurrence] = await client
    .select({
      classDate: liveSessionOccurrences.classDate,
      status: liveSessionOccurrences.status,
      thresholdPercent: liveSessionOccurrences.thresholdPercent
    })
    .from(liveSessionOccurrences)
    .innerJoin(batchLiveSessions, eq(batchLiveSessions.id, liveSessionOccurrences.liveSessionId))
    .where(
      and(
        eq(liveSessionOccurrences.id, occurrenceId),
        eq(liveSessionOccurrences.liveSessionId, sessionId),
        eq(batchLiveSessions.batchId, batchId),
        eq(batchLiveSessions.deliveryMode, 'zoom_managed')
      )
    )
    .limit(1);
  return occurrence ?? null;
}

/** One class's rows, or null when the class is not this session's (or the batch is out of scope). */
export async function getTutorClassAttendance(
  client: DbClient,
  scope: AcademicScope,
  batchId: string,
  sessionId: string,
  occurrenceId: string
): Promise<TutorClassAttendance | null> {
  if (!isBatchInScope(scope, batchId) || !validIds(batchId, sessionId, occurrenceId)) return null;
  const occurrence = await classOfSession(client, batchId, sessionId, occurrenceId);
  if (!occurrence) return null;
  const rows = await client
    .select({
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

export interface TutorOverrideInput {
  batchId: string;
  sessionId: string;
  occurrenceId: string;
  studentId: number;
  status: AttendanceStatus;
  reason: string;
  /** users.id of the tutor, stored as who made the change. */
  userId: string;
}

export type TutorOverrideResult = { ok: true } | { ok: false; code: 'not_found' | 'invalid_reason' | 'no_record' };

/**
 * Sets one student's status for one class by hand (D-5: tutors and admins, with a required reason). Later fetches
 * from Zoom keep it. Fails as not_found for a class outside the tutor's batches.
 */
export async function overrideTutorAttendance(
  client: DbClient,
  scope: AcademicScope,
  input: TutorOverrideInput
): Promise<TutorOverrideResult> {
  if (!isBatchInScope(scope, input.batchId) || !validIds(input.batchId, input.sessionId, input.occurrenceId)) {
    return { ok: false, code: 'not_found' };
  }
  const reason = validateOverrideReason(input.reason);
  if (!reason) return { ok: false, code: 'invalid_reason' };
  if (!(await classOfSession(client, input.batchId, input.sessionId, input.occurrenceId))) return { ok: false, code: 'not_found' };
  const updated = await client
    .update(liveAttendance)
    .set({ status: input.status, source: 'manual', overrideReason: reason, overriddenByUserId: input.userId, updatedAt: sql`now()` })
    .where(
      and(
        eq(liveAttendance.occurrenceId, input.occurrenceId),
        eq(liveAttendance.studentId, input.studentId),
        eq(liveAttendance.batchId, input.batchId)
      )
    )
    .returning({ id: liveAttendance.id });
  return updated.length > 0 ? { ok: true } : { ok: false, code: 'no_record' };
}
