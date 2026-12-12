import 'server-only';

import { istDateOf } from '@rms/academic/live-sessions';
import { matchOccurrences, planNextSeries, registrationChanges, zoomName, zoomRecurrenceFor } from '@rms/academic/live-zoom';
import type { ZoomLiveStore } from '@/lib/db/queries/zoom-live';
import { ZoomError, type ZoomClient } from './client';

/**
 * Keeps Zoom-managed live sessions in step with Zoom (live-attendance plan, Phase 1):
 *  - creates the first Zoom series and each next one before the current runs out (60 classes per series);
 *  - registers every enrolled student on each running series and cancels tickets of students who left;
 *  - cancels single class dates; deletes a session's Zoom meetings.
 * Every step is idempotent, so a late, repeated or interrupted run is harmless. Each Zoom call spends one unit of
 * `budget`, which bounds a run's length; whatever is left is picked up by the next run.
 * Never logs or returns join links, emails or Zoom messages: outcomes are counts and short codes.
 */

export interface SyncBudget {
  calls: number;
}

export interface SyncDeps {
  client: ZoomClient;
  store: ZoomLiveStore;
  now: Date;
  budget: SyncBudget;
}

export interface SyncOutcome {
  seriesCreated: number;
  registered: number;
  cancelled: number;
  failedRegistrations: number;
  /** True when the budget ran out before the session was fully in step. */
  pending: boolean;
  error: string | null;
}

const emptyOutcome = (): SyncOutcome => ({
  seriesCreated: 0,
  registered: 0,
  cancelled: 0,
  failedRegistrations: 0,
  pending: false,
  error: null
});

function codeOf(error: unknown): string {
  return error instanceof ZoomError ? error.code : 'sync_failed';
}

function spend(budget: SyncBudget): boolean {
  if (budget.calls <= 0) return false;
  budget.calls -= 1;
  return true;
}

/** Checks that the host exists in the RMS Zoom account and is licensed (registration needs a paid licence). */
export async function checkZoomHost(client: ZoomClient, host: string): Promise<string | null> {
  try {
    const user = await client.getUser(host);
    if (user.status !== 'active') return 'host_inactive';
    if (user.type !== 2) return 'host_not_licensed';
    return null;
  } catch (error) {
    if (error instanceof ZoomError && error.code === 'zoom_not_found') return 'host_not_found';
    return codeOf(error);
  }
}

export async function syncZoomSession(sessionId: string, deps: SyncDeps): Promise<SyncOutcome> {
  const { client, store, budget } = deps;
  const outcome = emptyOutcome();
  const session = await store.getSession(sessionId);
  if (!session) return outcome;
  const today = istDateOf(deps.now);

  try {
    await store.markFinishedSeries(sessionId, today);
    const schedule = {
      recurrenceDays: session.recurrenceDays,
      startTime: session.startTime,
      durationMinutes: session.durationMinutes,
      startsOn: session.startsOn,
      endsOn: session.endsOn
    };

    // 1. Series: create the first one, or the next one when the latest is running low.
    const existing = (await store.listSeries(sessionId)).filter((s) => s.status !== 'deleted');
    const latest = existing[0] ?? null; // ordered by last date, newest first
    const dates = planNextSeries(schedule, latest && { firstDate: latest.firstDate, lastDate: latest.lastDate }, today);
    if (dates.length > 0) {
      if (!spend(budget)) {
        outcome.pending = true;
      } else {
        const meeting = await client.createRecurringMeeting(session.zoomHostUser, zoomRecurrenceFor(schedule, dates, session.title));
        await store.insertSeries(sessionId, {
          zoomMeetingId: meeting.id,
          dates,
          occurrenceIds: matchOccurrences(dates, meeting.occurrences)
        });
        outcome.seriesCreated += 1;
      }
    }

    // 2. Registrations on every series that still has classes to come.
    const running = (await store.listSeries(sessionId)).filter((s) => s.status === 'active' && s.lastDate >= today);
    if (running.length > 0) {
      const enrolled = await store.listEnrolledStudents(session.batchId);
      for (const series of running) {
        const registrations = await store.listRegistrations(series.id);
        const { toRegister, toCancel } = registrationChanges(enrolled, registrations);

        for (const studentId of toCancel) {
          const reg = registrations.find((r) => r.studentId === studentId)!;
          if (!spend(budget)) {
            outcome.pending = true;
            break;
          }
          try {
            await client.cancelRegistrant(series.zoomMeetingId, { id: reg.zoomRegistrantId, email: reg.email });
          } catch (error) {
            // Already gone in Zoom: our record just catches up.
            if (!(error instanceof ZoomError && error.code === 'zoom_not_found')) throw error;
          }
          await store.markRegistrationCancelled(series.id, studentId);
          outcome.cancelled += 1;
        }

        for (const student of toRegister) {
          if (!spend(budget)) {
            outcome.pending = true;
            break;
          }
          try {
            const reg = await client.addRegistrant(series.zoomMeetingId, { email: student.email, ...zoomName(student.fullName) });
            await store.saveRegistration(series.id, session.batchId, student.studentId, reg.registrantId, reg.joinUrl);
            outcome.registered += 1;
          } catch (error) {
            // One bad address must not block the rest; a rate limit or outage stops this run.
            if (error instanceof ZoomError && error.code === 'zoom_bad_request') {
              outcome.failedRegistrations += 1;
              continue;
            }
            throw error;
          }
        }
        if (outcome.pending) break;
      }
    }

    if (outcome.failedRegistrations > 0) outcome.error = 'registration_failed';
  } catch (error) {
    outcome.error = codeOf(error);
    if (error instanceof ZoomError && error.code === 'zoom_rate_limited') outcome.pending = true;
  }

  await store.recordSyncResult(sessionId, outcome.error);
  return outcome;
}

/** Cancels one future class date in Zoom and in our records. */
export async function cancelZoomClassDate(
  sessionId: string,
  classDate: string,
  deps: Omit<SyncDeps, 'budget'>
): Promise<{ ok: true } | { ok: false; error: 'not_found' | 'already_cancelled' | 'in_past' | string }> {
  if (classDate < istDateOf(deps.now)) return { ok: false, error: 'in_past' };
  const occurrence = await deps.store.getOccurrence(sessionId, classDate);
  if (!occurrence) return { ok: false, error: 'not_found' };
  if (occurrence.status === 'cancelled') return { ok: false, error: 'already_cancelled' };
  try {
    if (occurrence.zoomOccurrenceId) await deps.client.deleteOccurrence(occurrence.zoomMeetingId, occurrence.zoomOccurrenceId);
  } catch (error) {
    if (!(error instanceof ZoomError && error.code === 'zoom_not_found')) return { ok: false, error: codeOf(error) };
  }
  await deps.store.markOccurrenceCancelled(occurrence.id);
  return { ok: true };
}

/** Deletes every Zoom meeting of a session (before the session row is deleted). Meetings already gone are fine. */
export async function deleteZoomSessionMeetings(
  sessionId: string,
  deps: Omit<SyncDeps, 'budget' | 'now'>
): Promise<{ ok: true } | { ok: false; error: string }> {
  for (const series of await deps.store.listSeries(sessionId)) {
    if (series.status === 'deleted') continue;
    try {
      await deps.client.deleteMeeting(series.zoomMeetingId);
    } catch (error) {
      if (!(error instanceof ZoomError && error.code === 'zoom_not_found')) return { ok: false, error: codeOf(error) };
    }
    await deps.store.markSeriesDeleted(series.id);
  }
  return { ok: true };
}

export interface JobSummary {
  sessions: number;
  seriesCreated: number;
  registered: number;
  cancelled: number;
  failedRegistrations: number;
  errors: number;
  pending: boolean;
}

/** One scheduled run: syncs every Zoom-managed session in turn until the budget is spent. */
export async function runLiveSessionJob(deps: SyncDeps): Promise<JobSummary> {
  const summary: JobSummary = { sessions: 0, seriesCreated: 0, registered: 0, cancelled: 0, failedRegistrations: 0, errors: 0, pending: false };
  const ids = await deps.store.listSessionIdsToSync(istDateOf(deps.now));
  for (const id of ids) {
    if (deps.budget.calls <= 0) {
      summary.pending = true;
      break;
    }
    const o = await syncZoomSession(id, deps);
    summary.sessions += 1;
    summary.seriesCreated += o.seriesCreated;
    summary.registered += o.registered;
    summary.cancelled += o.cancelled;
    summary.failedRegistrations += o.failedRegistrations;
    if (o.error) summary.errors += 1;
    if (o.pending) summary.pending = true;
    if (o.error === 'zoom_rate_limited' || o.error === 'zoom_auth_failed') break;
  }
  return summary;
}
