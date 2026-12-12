/**
 * Attendance rules for Zoom-managed live sessions (docs/plans/live-attendance-plan.md §6). Pure: no database, no
 * network, no clock of its own, so every rule is unit-tested.
 *
 * - Minutes: the student's join→leave segments for one class, clipped to the scheduled class time (time before the
 *   start or after the end does not count), overlaps merged (two devices or a reconnect are not counted twice).
 * - Present: minutes ≥ threshold % of the scheduled duration; otherwise absent.
 * - Excused / manual: set by a person with a reason, never changed by a recalculation.
 * - Attendance % = present ÷ (classes held while enrolled − excused).
 */

import { istDateOf, istInstant } from './live-sessions';

export type AttendanceStatus = 'present' | 'absent' | 'excused';
export type AttendanceSource = 'zoom' | 'csv' | 'manual';

export interface Segment {
  joinTime: Date;
  leaveTime: Date;
}

/** Whole minutes a student attended one class, clipped to its scheduled time and with overlaps merged. */
export function attendedMinutes(segments: readonly Segment[], classStart: Date, durationMinutes: number): number {
  const start = classStart.getTime();
  const end = start + durationMinutes * 60_000;
  const clipped = segments
    .map((s) => [Math.max(s.joinTime.getTime(), start), Math.min(s.leaveTime.getTime(), end)] as const)
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  let total = 0;
  let current: [number, number] | null = null;
  for (const [a, b] of clipped) {
    if (current && a <= current[1]) current[1] = Math.max(current[1], b);
    else {
      if (current) total += current[1] - current[0];
      current = [a, b];
    }
  }
  if (current) total += current[1] - current[0];
  return Math.min(durationMinutes, Math.round(total / 60_000));
}

/** Present when the student stayed at least `thresholdPercent` of the scheduled duration. */
export function statusFromMinutes(minutes: number, durationMinutes: number, thresholdPercent: number): 'present' | 'absent' {
  return minutes * 100 >= thresholdPercent * durationMinutes ? 'present' : 'absent';
}

/** Scheduled start of a class on an IST date. */
export function classStartOf(classDate: string, startTime: string): Date {
  return istInstant(classDate, startTime);
}

/** The held Zoom instances that belong to a class date: those that started on that IST date. */
export function instancesForDate<T extends { startTime: string }>(instances: readonly T[], classDate: string): T[] {
  return instances.filter((i) => istDateOf(new Date(i.startTime)) === classDate);
}

export interface TicketAtClass {
  studentId: number;
  batchId: string;
  zoomRegistrantId: string;
  status: 'active' | 'cancelled';
  createdAt: Date;
  cancelledAt: Date | null;
}

/**
 * Students who count for a class: they held a ticket for its series while the class ran (registered before it ended,
 * not cancelled before it started). A student who joined the batch later is "not enrolled yet", never absent.
 */
export function ticketsForClass(tickets: readonly TicketAtClass[], classStart: Date, classEnd: Date): TicketAtClass[] {
  return tickets.filter(
    (t) => t.createdAt < classEnd && (t.status === 'active' || (t.cancelledAt !== null && t.cancelledAt > classStart))
  );
}

export interface ParticipantSegment {
  registrantId: string | null;
  email: string | null;
  /** Display name from Zoom, used only to describe an unmatched participant. */
  name?: string | null;
  joinTime: string;
  leaveTime: string;
}

export interface ComputedAttendance {
  studentId: number;
  batchId: string;
  minutesAttended: number;
  firstJoinAt: Date | null;
  lastLeaveAt: Date | null;
  status: 'present' | 'absent';
}

/** A person in the report who matched no ticket of ours (plan D-9), with their time in the class. */
export interface UnmatchedParticipant {
  /** Stable within a class: email, else registrant id, else display name, else the first visit's times. */
  key: string;
  displayName: string;
  email: string | null;
  minutes: number;
  firstJoinAt: Date;
  lastLeaveAt: Date;
}

/**
 * One row per counted student for one class, from the Zoom participant segments matched on registrant id. Also
 * lists the people who attended without a ticket of ours (the host, identified by email, is left out).
 */
export function computeClassAttendance(input: {
  tickets: readonly TicketAtClass[];
  segments: readonly ParticipantSegment[];
  classStart: Date;
  durationMinutes: number;
  thresholdPercent: number;
  hostEmail: string | null;
}): { rows: ComputedAttendance[]; unmatchedParticipants: number; unmatched: UnmatchedParticipant[] } {
  const { classStart, durationMinutes, thresholdPercent } = input;
  const classEnd = new Date(classStart.getTime() + durationMinutes * 60_000);
  const counted = ticketsForClass(input.tickets, classStart, classEnd);
  const knownRegistrants = new Set(input.tickets.map((t) => t.zoomRegistrantId));
  const byRegistrant = new Map<string, Segment[]>();
  const unmatched = new Map<string, { displayName: string; email: string | null; segments: Segment[] }>();
  const host = input.hostEmail?.trim().toLowerCase() || null;

  for (const s of input.segments) {
    const segment = { joinTime: new Date(s.joinTime), leaveTime: new Date(s.leaveTime) };
    if (Number.isNaN(segment.joinTime.getTime()) || Number.isNaN(segment.leaveTime.getTime())) continue;
    if (s.registrantId && knownRegistrants.has(s.registrantId)) {
      const list = byRegistrant.get(s.registrantId) ?? [];
      list.push(segment);
      byRegistrant.set(s.registrantId, list);
    } else if (!(host && s.email?.trim().toLowerCase() === host)) {
      const email = s.email?.trim().toLowerCase() || null;
      const name = s.name?.trim() || null;
      const key = email
        ? `e:${email}`
        : s.registrantId
          ? `r:${s.registrantId}`
          : name
            ? `n:${name.toLowerCase()}`
            : `t:${segment.joinTime.toISOString()}|${segment.leaveTime.toISOString()}`;
      const entry = unmatched.get(key) ?? { displayName: name ?? email ?? 'Unknown participant', email, segments: [] };
      entry.segments.push(segment);
      unmatched.set(key, entry);
    }
  }

  const rows = counted.map((t) => {
    const segments = byRegistrant.get(t.zoomRegistrantId) ?? [];
    const minutesAttended = attendedMinutes(segments, classStart, durationMinutes);
    const joins = segments.map((s) => s.joinTime.getTime());
    const leaves = segments.map((s) => s.leaveTime.getTime());
    return {
      studentId: t.studentId,
      batchId: t.batchId,
      minutesAttended,
      firstJoinAt: joins.length ? new Date(Math.min(...joins)) : null,
      lastLeaveAt: leaves.length ? new Date(Math.max(...leaves)) : null,
      status: statusFromMinutes(minutesAttended, durationMinutes, thresholdPercent)
    };
  });
  const unmatchedList = [...unmatched.entries()].map(([key, u]) => ({
    key,
    displayName: u.displayName,
    email: u.email,
    minutes: attendedMinutes(u.segments, classStart, durationMinutes),
    firstJoinAt: new Date(Math.min(...u.segments.map((s) => s.joinTime.getTime()))),
    lastLeaveAt: new Date(Math.max(...u.segments.map((s) => s.leaveTime.getTime())))
  }));
  return { rows, unmatchedParticipants: unmatchedList.length, unmatched: unmatchedList };
}

/** Attendance % for one student, or null when no class counts yet. */
export function attendancePercent(statuses: readonly AttendanceStatus[]): number | null {
  const excused = statuses.filter((s) => s === 'excused').length;
  const counted = statuses.length - excused;
  if (counted <= 0) return null;
  return Math.round((statuses.filter((s) => s === 'present').length * 100) / counted);
}

/** An override must say why (plan §6): 3–500 characters after trimming. */
export function validateOverrideReason(reason: string): string | null {
  const trimmed = reason.trim();
  return trimmed.length >= 3 && trimmed.length <= 500 ? trimmed : null;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const IST_OFFSET_MS = 330 * 60_000;

/** 'Mon, 14 Dec 2026' for an IST calendar date ('YYYY-MM-DD'); independent of the server's locale and time zone. */
export function formatClassDate(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  return `${WEEKDAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** '19:02' in IST, or '–'. */
export function formatIstClock(instant: Date | null): string {
  if (!instant) return '–';
  return new Date(instant.getTime() + IST_OFFSET_MS).toISOString().slice(11, 16);
}

/** True once the class on `classDate` (starting `startTime` IST, lasting `durationMinutes`) has ended at `now`. */
export function classHasEnded(classDate: string, startTime: string, durationMinutes: number, now: Date): boolean {
  return classStartOf(classDate, startTime).getTime() + durationMinutes * 60_000 <= now.getTime();
}

/** Plain label for an occurrence's attendance state, shared by the admin and tutor views. */
export function classStateLabel(status: string, ended: boolean): string {
  if (status === 'held') return 'Held';
  if (status === 'cancelled') return 'Cancelled';
  if (status === 'no_data') return 'Not held on Zoom';
  return ended ? 'Waiting for Zoom' : 'Upcoming';
}
