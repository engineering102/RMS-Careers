/**
 * Rules for Zoom-managed live sessions (docs/plans/live-attendance-plan.md). Pure: no database, no network, no clock
 * of its own (callers pass `today`), so every rule is unit-tested.
 *
 * A zoom_managed session's classes are the dates its weekly schedule produces. Zoom caps a recurring meeting at 60
 * occurrences (confirmed in Phase 0), so the dates are covered by a chain of Zoom "series", each a recurring meeting
 * of at most 60 classes. A new series is created once the latest one is running low.
 */

import { istDateOf, isoWeekday, nextOccurrence, validateSchedule, type LiveSchedule } from './live-sessions';

/** Occurrence cap of one Zoom recurring meeting (Phase 0 evidence). */
export const ZOOM_MAX_OCCURRENCES = 60;
/** Create the next series once the latest one has this many classes or fewer still to come. */
export const ROLLOVER_REMAINING_CLASSES = 10;
export const DEFAULT_ATTENDANCE_THRESHOLD = 60;

const DAY_MS = 24 * 60 * 60 * 1000;

function addDays(date: string, days: number): string {
  return new Date(new Date(`${date}T00:00:00Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Class dates ('YYYY-MM-DD', IST) of a schedule, in order, starting at `from` (inclusive) or the schedule's start
 * date if later, up to its end date, at most `limit` of them. Invalid schedules have none.
 */
export function classDates(schedule: LiveSchedule, from: string, limit: number): string[] {
  if (validateSchedule(schedule) || limit <= 0) return [];
  const dates: string[] = [];
  let date = schedule.startsOn && schedule.startsOn > from ? schedule.startsOn : from;
  // A weekly schedule has at least one class every 7 days, so this loop ends within 7 * limit days.
  for (let i = 0; dates.length < limit && i < limit * 7 + 7; i++, date = addDays(date, 1)) {
    if (schedule.endsOn && date > schedule.endsOn) break;
    if (schedule.recurrenceDays.includes(isoWeekday(date))) dates.push(date);
  }
  return dates;
}

export interface SeriesSummary {
  firstDate: string;
  lastDate: string;
}

/**
 * The class dates the next Zoom series should cover, or an empty list when none is needed yet (or ever).
 * - No series yet: from today (or the start date), up to 60 classes.
 * - Otherwise only when the latest series has at most ROLLOVER_REMAINING_CLASSES classes left from today; the new
 *   series starts the day after it ends, so dates never overlap.
 */
export function planNextSeries(schedule: LiveSchedule, latest: SeriesSummary | null, today: string): string[] {
  if (!latest) return classDates(schedule, today, ZOOM_MAX_OCCURRENCES);
  const remaining = classDates({ ...schedule, endsOn: latest.lastDate }, today, ROLLOVER_REMAINING_CLASSES + 1).length;
  if (remaining > ROLLOVER_REMAINING_CLASSES) return [];
  const from = addDays(latest.lastDate, 1);
  return classDates(schedule, from > today ? from : today, ZOOM_MAX_OCCURRENCES);
}

/** Zoom's weekday numbering: 1 = Sunday .. 7 = Saturday (ISO 7 = Sunday becomes 1). */
export function zoomWeekday(iso: number): number {
  return iso === 7 ? 1 : iso + 1;
}

export interface ZoomRecurringMeetingSpec {
  topic: string;
  /** Local wall-clock start of the first class, 'YYYY-MM-DDTHH:MM:00', read in `timezone`. */
  start_time: string;
  timezone: 'Asia/Kolkata';
  duration: number;
  recurrence: { type: 2; repeat_interval: 1; weekly_days: string; end_times: number };
}

/**
 * The Zoom recurrence that produces exactly `dates`: weekly on the schedule's days, starting on the first date, for
 * `dates.length` occurrences. `dates` must come from classDates/planNextSeries for the same schedule.
 */
export function zoomRecurrenceFor(schedule: LiveSchedule, dates: readonly string[], topic: string): ZoomRecurringMeetingSpec {
  if (dates.length === 0 || dates.length > ZOOM_MAX_OCCURRENCES) {
    throw new RangeError(`A Zoom series needs 1..${ZOOM_MAX_OCCURRENCES} dates, got ${dates.length}.`);
  }
  const weekly = [...schedule.recurrenceDays].sort((a, b) => a - b).map(zoomWeekday).sort((a, b) => a - b);
  return {
    topic: topic.slice(0, 200),
    start_time: `${dates[0]}T${schedule.startTime}:00`,
    timezone: 'Asia/Kolkata',
    duration: schedule.durationMinutes,
    recurrence: { type: 2, repeat_interval: 1, weekly_days: weekly.join(','), end_times: dates.length }
  };
}

/**
 * Pairs Zoom's occurrences with our class dates by IST date. Zoom returns start times in UTC; a class at 19:00 IST
 * is 13:30Z the same day, and an early-morning IST class is the previous UTC day, so convert before comparing.
 */
export function matchOccurrences(
  dates: readonly string[],
  zoomOccurrences: ReadonlyArray<{ occurrence_id: string; start_time: string }>
): Map<string, string> {
  const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
  const byDate = new Map<string, string>();
  for (const o of zoomOccurrences) {
    const istDate = new Date(Date.parse(o.start_time) + IST_OFFSET_MS).toISOString().slice(0, 10);
    if (dates.includes(istDate)) byDate.set(istDate, o.occurrence_id);
  }
  return byDate;
}

export interface EnrolledStudent {
  studentId: number;
  email: string;
  fullName: string;
}

export interface SeriesRegistration {
  studentId: number;
  status: 'active' | 'cancelled';
}

/**
 * What one series needs to match the batch's current enrolments: students to register (enrolled, no active ticket)
 * and tickets to cancel (active, no longer enrolled). A cancelled ticket of a re-enrolled student is registered again.
 */
export function registrationChanges(
  enrolled: readonly EnrolledStudent[],
  registered: readonly SeriesRegistration[]
): { toRegister: EnrolledStudent[]; toCancel: number[] } {
  const enrolledIds = new Set(enrolled.map((s) => s.studentId));
  const activeIds = new Set(registered.filter((r) => r.status === 'active').map((r) => r.studentId));
  return {
    toRegister: enrolled.filter((s) => !activeIds.has(s.studentId)),
    toCancel: [...activeIds].filter((id) => !enrolledIds.has(id))
  };
}

/** Zoom requires a first and last name; split a full name, falling back to a neutral last name. */
export function zoomName(fullName: string): { first_name: string; last_name: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { first_name: 'Student', last_name: 'RMS' };
  if (parts.length === 1) return { first_name: parts[0].slice(0, 64), last_name: '-' };
  return { first_name: parts.slice(0, -1).join(' ').slice(0, 64), last_name: parts[parts.length - 1].slice(0, 64) };
}

export function validateThreshold(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= 100;
}

// ---------------------------------------------------------------------------------------------------------------
// Phase 2: student join
// ---------------------------------------------------------------------------------------------------------------

/**
 * The current or next class of a schedule that is not cancelled, plus the first cancelled class skipped on the way
 * (so a student can be told "the class on 16 Dec was cancelled"). Looks at most 60 classes ahead.
 */
export function nextHeldClass(
  schedule: LiveSchedule,
  now: Date,
  cancelledDates: Iterable<string>
): { next: { start: Date; end: Date } | null; skippedCancelled: string | null } {
  const cancelled = new Set(cancelledDates);
  let cursor = now;
  let skippedCancelled: string | null = null;
  for (let i = 0; i < ZOOM_MAX_OCCURRENCES; i++) {
    const occurrence = nextOccurrence(schedule, cursor);
    if (!occurrence) return { next: null, skippedCancelled };
    const date = istDateOf(occurrence.start);
    if (!cancelled.has(date)) return { next: occurrence, skippedCancelled };
    skippedCancelled ??= date;
    cursor = occurrence.end;
  }
  return { next: null, skippedCancelled };
}

export interface StudentTicket {
  seriesFirstDate: string;
  seriesLastDate: string;
  seriesStatus: string;
  ticketStatus: string;
  joinUrl: string | null;
}

/**
 * The personal Zoom link a student should use today: their active ticket in the earliest active series that has not
 * finished yet (series are back to back, so that is the one running now or starting next). Null when the student has
 * no such ticket yet, i.e. the registration job has not reached them.
 */
export function pickJoinTicket(tickets: readonly StudentTicket[], today: string): string | null {
  const usable = tickets
    .filter((t) => t.seriesStatus === 'active' && t.ticketStatus === 'active' && t.joinUrl && t.seriesLastDate >= today)
    .sort((a, b) => a.seriesFirstDate.localeCompare(b.seriesFirstDate));
  return usable[0]?.joinUrl ?? null;
}
