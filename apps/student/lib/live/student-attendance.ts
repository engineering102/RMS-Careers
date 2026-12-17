/**
 * A student's own live-class attendance in one batch (live-attendance plan §7, D-4). Pure: the query file reads the
 * rows, this file decides what the student sees, so every rule is unit-tested.
 *
 * - Only classes that have ended are listed; future classes live on the calendar.
 * - A class with an attendance row shows its status (present / absent / excused) and minutes.
 * - A class without a row is listed only if the student was registered for that session before the class ended:
 *   cancelled, not held on Zoom, or still being recorded. Earlier classes are "before you joined" and are left out.
 * - Attendance % = present ÷ (classes with a row − excused), the same rule tutors and admins see.
 */
import { attendancePercent, classHasEnded, classStartOf, type AttendanceStatus } from '@rms/academic/live-attendance';

export interface AttendanceSessionInput {
  id: string;
  title: string;
  startTime: string;
  durationMinutes: number;
  attendanceThresholdPercent: number;
}

export interface AttendanceOccurrenceInput {
  id: string;
  sessionId: string;
  classDate: string;
  /** scheduled | cancelled | held | no_data */
  status: string;
  thresholdPercent: number | null;
}

export interface AttendanceRowInput {
  occurrenceId: string;
  status: AttendanceStatus;
  minutesAttended: number;
}

/** What one past class shows the student. */
export type StudentClassState = AttendanceStatus | 'recording' | 'cancelled' | 'not_held';

export interface StudentClassAttendance {
  occurrenceId: string;
  sessionId: string;
  sessionTitle: string;
  classDate: string;
  startTime: string;
  durationMinutes: number;
  state: StudentClassState;
  /** Minutes counted from Zoom; null when the class has no attendance row. */
  minutesAttended: number | null;
  /** Minutes needed to be present for this class. */
  minutesNeeded: number;
}

export interface AttendanceTotals {
  present: number;
  absent: number;
  excused: number;
  /** null until at least one class counts. */
  percent: number | null;
}

export interface StudentSessionAttendance extends AttendanceTotals {
  sessionId: string;
  title: string;
  thresholdPercent: number;
  durationMinutes: number;
}

export interface StudentAttendanceView {
  overall: AttendanceTotals;
  sessions: StudentSessionAttendance[];
  /** Newest first. */
  classes: StudentClassAttendance[];
}

function totals(statuses: readonly AttendanceStatus[]): AttendanceTotals {
  return {
    present: statuses.filter((s) => s === 'present').length,
    absent: statuses.filter((s) => s === 'absent').length,
    excused: statuses.filter((s) => s === 'excused').length,
    percent: attendancePercent(statuses)
  };
}

/** Minutes needed to be present: the smallest whole minute count that meets the threshold. */
export function minutesNeeded(durationMinutes: number, thresholdPercent: number): number {
  return Math.ceil((thresholdPercent * durationMinutes) / 100);
}

export function buildStudentAttendance(input: {
  sessions: readonly AttendanceSessionInput[];
  occurrences: readonly AttendanceOccurrenceInput[];
  rows: readonly AttendanceRowInput[];
  /** Per session: when the student was first registered for it on Zoom. Missing = never registered. */
  registeredSince: ReadonlyMap<string, Date>;
  now: Date;
}): StudentAttendanceView {
  const sessionById = new Map(input.sessions.map((s) => [s.id, s]));
  const rowByOccurrence = new Map(input.rows.map((r) => [r.occurrenceId, r]));
  const classes: StudentClassAttendance[] = [];

  for (const o of input.occurrences) {
    const session = sessionById.get(o.sessionId);
    if (!session) continue;
    if (!classHasEnded(o.classDate, session.startTime, session.durationMinutes, input.now)) continue;
    const threshold = o.thresholdPercent ?? session.attendanceThresholdPercent;
    const row = rowByOccurrence.get(o.id);
    let state: StudentClassState;
    if (row) state = row.status;
    else {
      const since = input.registeredSince.get(o.sessionId);
      const classEnd = classStartOf(o.classDate, session.startTime).getTime() + session.durationMinutes * 60_000;
      if (!since || since.getTime() >= classEnd) continue;
      if (o.status === 'cancelled') state = 'cancelled';
      else if (o.status === 'no_data') state = 'not_held';
      else if (o.status === 'held') continue; // Held without a row: the student did not count for it (not enrolled then).
      else state = 'recording';
    }
    classes.push({
      occurrenceId: o.id,
      sessionId: o.sessionId,
      sessionTitle: session.title,
      classDate: o.classDate,
      startTime: session.startTime,
      durationMinutes: session.durationMinutes,
      state,
      minutesAttended: row ? row.minutesAttended : null,
      minutesNeeded: minutesNeeded(session.durationMinutes, threshold)
    });
  }

  classes.sort((a, b) => (a.classDate === b.classDate ? b.startTime.localeCompare(a.startTime) : b.classDate.localeCompare(a.classDate)));

  const counted = (c: StudentClassAttendance): c is StudentClassAttendance & { state: AttendanceStatus } =>
    c.state === 'present' || c.state === 'absent' || c.state === 'excused';
  const sessions = input.sessions
    .map((s) => {
      const mine = classes.filter((c) => c.sessionId === s.id);
      return {
        sessionId: s.id,
        title: s.title,
        thresholdPercent: s.attendanceThresholdPercent,
        durationMinutes: s.durationMinutes,
        listed: mine.length,
        ...totals(mine.filter(counted).map((c) => c.state))
      };
    })
    .filter((s) => s.listed > 0)
    .map(({ listed: _listed, ...s }) => s);

  return { overall: totals(classes.filter(counted).map((c) => c.state)), sessions, classes };
}

export const CLASS_STATE_LABELS: Record<StudentClassState, string> = {
  present: 'Present',
  absent: 'Absent',
  excused: 'Excused',
  recording: 'Being recorded',
  cancelled: 'Cancelled',
  not_held: 'Not held on Zoom'
};
