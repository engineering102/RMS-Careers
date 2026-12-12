import 'server-only';

import { istDateOf } from '@rms/academic/live-sessions';
import { classStartOf, computeClassAttendance, instancesForDate } from '@rms/academic/live-attendance';
import type { OccurrenceContext, ZoomAttendanceStore } from '@/lib/db/queries/zoom-attendance';
import { ZoomError, type ZoomClient, type ZoomPastInstance } from './client';
import type { SyncBudget } from './live-sync';

/**
 * Fetches attendance from Zoom after each class (live-attendance plan, Phase 3): finds the held Zoom instance(s) of
 * the class date, reads their participants, matches them to our tickets on registrant id and stores one row per
 * counted student. Idempotent: running it again refreshes minutes and leaves manual overrides alone.
 * Outcomes are short codes and counts; names, emails and Zoom data are never logged or returned.
 */

/** Zoom publishes the report within seconds (Phase 0); wait a little longer for stragglers. */
export const REPORT_DELAY_MS = 10 * 60_000;
/** A class with no Zoom report a day after it ended was not held on Zoom. */
export const NO_DATA_AFTER_MS = 24 * 60 * 60_000;
/** How far back the job looks for classes still missing attendance. */
export const LOOKBACK_DAYS = 14;

export interface AttendanceDeps {
  client: ZoomClient;
  store: ZoomAttendanceStore;
  now: Date;
  budget: SyncBudget;
  /** Past instances per Zoom meeting, shared within one run (one Zoom call per meeting). */
  instanceCache?: Map<string, ZoomPastInstance[]>;
}

export type ClassSyncResult =
  | 'held'
  | 'waiting'
  | 'no_data'
  | 'not_ended'
  | 'cancelled'
  | 'pending'
  | ZoomError['code'];

function classWindow(ctx: OccurrenceContext): { start: Date; end: Date } {
  const start = classStartOf(ctx.classDate, ctx.startTime);
  return { start, end: new Date(start.getTime() + ctx.durationMinutes * 60_000) };
}

export function isDue(ctx: OccurrenceContext, now: Date): boolean {
  return ctx.status !== 'cancelled' && classWindow(ctx).end.getTime() + REPORT_DELAY_MS <= now.getTime();
}

export async function syncClassAttendance(ctx: OccurrenceContext, deps: AttendanceDeps): Promise<ClassSyncResult> {
  if (ctx.status === 'cancelled') return 'cancelled';
  if (!isDue(ctx, deps.now)) return 'not_ended';
  const { start, end } = classWindow(ctx);
  const cache = deps.instanceCache ?? new Map<string, ZoomPastInstance[]>();
  try {
    let instances = cache.get(ctx.zoomMeetingId);
    if (!instances) {
      if (deps.budget.calls <= 0) return 'pending';
      deps.budget.calls -= 1;
      try {
        instances = await deps.client.listPastInstances(ctx.zoomMeetingId);
      } catch (error) {
        // Zoom answers 404 for a meeting that has never been held.
        if (!(error instanceof ZoomError && error.code === 'zoom_not_found')) throw error;
        instances = [];
      }
      cache.set(ctx.zoomMeetingId, instances);
    }

    const held = instancesForDate(instances, ctx.classDate);
    if (held.length === 0) {
      if (deps.now.getTime() > end.getTime() + NO_DATA_AFTER_MS) {
        await deps.store.markOccurrence(ctx.id, { status: 'no_data', syncError: null });
        return 'no_data';
      }
      await deps.store.markOccurrence(ctx.id, { syncError: 'report_not_ready' });
      return 'waiting';
    }

    const segments = [];
    for (const instance of held) {
      if (deps.budget.calls <= 0) return 'pending';
      const page = await deps.client.listPastParticipants(instance.uuid);
      deps.budget.calls -= page.calls;
      segments.push(...page.segments);
    }

    const thresholdPercent = ctx.occurrenceThreshold ?? ctx.sessionThreshold;
    const { rows, unmatched } = computeClassAttendance({
      tickets: await deps.store.listSeriesTickets(ctx.seriesId),
      segments,
      classStart: start,
      durationMinutes: ctx.durationMinutes,
      thresholdPercent,
      hostEmail: ctx.zoomHostUser
    });
    await deps.store.saveClassAttendance(ctx.id, rows, 'zoom');
    await deps.store.saveUnmatchedParticipants(ctx.id, unmatched, 'zoom');
    await deps.store.markOccurrence(ctx.id, { status: 'held', thresholdPercent, syncError: null });
    return 'held';
  } catch (error) {
    const code = error instanceof ZoomError ? error.code : 'zoom_request_failed';
    await deps.store.markOccurrence(ctx.id, { syncError: code });
    return code;
  }
}

export interface AttendanceSummary {
  classesHeld: number;
  classesWaiting: number;
  classesNoData: number;
  errors: number;
  pending: boolean;
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Every class of the last LOOKBACK_DAYS that has ended and still has no attendance; optionally one session only. */
export async function runAttendanceSync(deps: AttendanceDeps, sessionId?: string): Promise<AttendanceSummary> {
  const summary: AttendanceSummary = { classesHeld: 0, classesWaiting: 0, classesNoData: 0, errors: 0, pending: false };
  const today = istDateOf(deps.now);
  const due = (await deps.store.listUnsyncedOccurrences(addDays(today, -LOOKBACK_DAYS), today, sessionId)).filter((o) => isDue(o, deps.now));
  const shared = { ...deps, instanceCache: deps.instanceCache ?? new Map<string, ZoomPastInstance[]>() };
  for (const occurrence of due) {
    const result = await syncClassAttendance(occurrence, shared);
    if (result === 'held') summary.classesHeld += 1;
    else if (result === 'waiting') summary.classesWaiting += 1;
    else if (result === 'no_data') summary.classesNoData += 1;
    else if (result === 'pending') {
      summary.pending = true;
      break;
    } else if (result !== 'not_ended' && result !== 'cancelled') {
      summary.errors += 1;
      if (result === 'zoom_rate_limited' || result === 'zoom_auth_failed') break;
    }
  }
  return summary;
}

// ---------------------------------------------------------------------------------------------------------------
// CSV import fallback (plan §6): the same rules, from Zoom's participant export instead of the API
// ---------------------------------------------------------------------------------------------------------------

export interface CsvImportParticipant {
  email: string | null;
  name?: string | null;
  joinTime: string;
  leaveTime: string;
}

export type CsvImportOutcome =
  | {
      ok: true;
      /** Students counted for the class (held a registration while it ran). */
      students: number;
      /** Of those, students who joined at all. */
      joined: number;
      /** People in the file who matched no registration (the host excluded). */
      unmatched: number;
    }
  | { ok: false; code: 'cancelled' | 'not_ended' | 'outside_class_time' };

/**
 * Stores attendance for one class from a Zoom participant CSV. Rows are matched to tickets by the registered email
 * (the export has no registrant ids). Saved with source 'csv'; manual overrides are kept, as with a Zoom fetch.
 */
export async function importClassAttendanceCsv(
  ctx: OccurrenceContext,
  participants: readonly CsvImportParticipant[],
  deps: { store: ZoomAttendanceStore; now: Date }
): Promise<CsvImportOutcome> {
  if (ctx.status === 'cancelled') return { ok: false, code: 'cancelled' };
  const { start, end } = classWindow(ctx);
  if (end.getTime() > deps.now.getTime()) return { ok: false, code: 'not_ended' };
  // A file for another date would mark everyone absent; refuse it instead.
  const overlaps = participants.some((p) => new Date(p.joinTime) < end && new Date(p.leaveTime) > start);
  if (!overlaps) return { ok: false, code: 'outside_class_time' };

  const [tickets, emails] = await Promise.all([
    deps.store.listSeriesTickets(ctx.seriesId),
    deps.store.listSeriesTicketEmails(ctx.seriesId)
  ]);
  const registrantByEmail = new Map(emails.map((e) => [e.email, e.zoomRegistrantId]));
  const thresholdPercent = ctx.occurrenceThreshold ?? ctx.sessionThreshold;
  const { rows, unmatched } = computeClassAttendance({
    tickets,
    segments: participants.map((p) => ({
      registrantId: (p.email && registrantByEmail.get(p.email)) || null,
      email: p.email,
      name: p.name ?? null,
      joinTime: p.joinTime,
      leaveTime: p.leaveTime
    })),
    classStart: start,
    durationMinutes: ctx.durationMinutes,
    thresholdPercent,
    hostEmail: ctx.zoomHostUser
  });
  await deps.store.saveClassAttendance(ctx.id, rows, 'csv');
  await deps.store.saveUnmatchedParticipants(ctx.id, unmatched, 'csv');
  await deps.store.markOccurrence(ctx.id, { status: 'held', thresholdPercent, syncError: null });
  return { ok: true, students: rows.length, joined: rows.filter((r) => r.minutesAttended > 0).length, unmatched: unmatched.length };
}
