'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { validateOverrideReason } from '@rms/academic/live-attendance';
import { requireAdmin } from '@/lib/authz';
import {
  getBatchLiveSession,
  listAttendanceForExport,
  overrideAttendance,
  resolveUnmatchedParticipant,
  zoomAttendanceStore
} from '@/lib/db/queries';
import { attendanceCsv } from '@/lib/live/attendance-csv';
import { getZoomClient } from '@/lib/zoom/client';
import { importClassAttendanceCsv, syncClassAttendance } from '@/lib/zoom/attendance-sync';
import { parseZoomParticipantsCsv } from '@/lib/live/zoom-participants-csv';
import { zoomMessage } from '@/lib/zoom/messages';

type Result<T = undefined> = { success: true; message?: string; data?: T } | { success: false; error: string };

const uuid = z.string().uuid();
const INTERACTIVE_REPORT_BUDGET = 25;

async function zoomSession(batchId: string, sessionId: string) {
  if (!uuid.safeParse(batchId).success || !uuid.safeParse(sessionId).success) return null;
  const session = await getBatchLiveSession(batchId, sessionId);
  return session && session.deliveryMode === 'zoom_managed' ? session : null;
}

function revalidate(batchId: string, sessionId: string) {
  revalidatePath(`/batches/${batchId}/live-lectures/${sessionId}/attendance`, 'layout');
}

/** "Fetch from Zoom again" for one class: also refreshes a class already held (manual overrides are kept). */
export async function refetchClassAttendanceAction(batchId: string, sessionId: string, occurrenceId: string): Promise<Result> {
  const authz = await requireAdmin();
  if (!authz.ok) return { success: false, error: authz.error };
  try {
    if (!(await zoomSession(batchId, sessionId)) || !uuid.safeParse(occurrenceId).success) {
      return { success: false, error: 'Class not found.' };
    }
    const ctx = await zoomAttendanceStore.getOccurrenceContext(occurrenceId);
    if (!ctx || ctx.liveSessionId !== sessionId || ctx.batchId !== batchId) return { success: false, error: 'Class not found.' };
    const client = getZoomClient();
    if (!client) return { success: false, error: zoomMessage('zoom_not_configured') };
    const result = await syncClassAttendance(ctx, { client, store: zoomAttendanceStore, now: new Date(), budget: { calls: INTERACTIVE_REPORT_BUDGET } });
    revalidate(batchId, sessionId);
    if (result === 'held') return { success: true, message: 'Attendance fetched from Zoom.' };
    if (result === 'no_data') return { success: true, message: 'Zoom has no record of this class, so it is marked “Not held on Zoom”.' };
    return { success: false, error: zoomMessage(result) };
  } catch {
    return { success: false, error: 'Fetching attendance failed.' };
  }
}

const overrideSchema = z.object({
  studentId: z.number().int().positive(),
  status: z.enum(['present', 'absent', 'excused']),
  reason: z.string().max(1000)
});

/** Sets one student's status for one class by hand, with a reason; later Zoom fetches never change it. */
export async function overrideAttendanceAction(
  batchId: string,
  sessionId: string,
  occurrenceId: string,
  input: { studentId: number; status: string; reason: string }
): Promise<Result> {
  const authz = await requireAdmin();
  if (!authz.ok) return { success: false, error: authz.error };
  const parsed = overrideSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: 'Choose a status.' };
  const reason = validateOverrideReason(parsed.data.reason);
  if (!reason) return { success: false, error: 'Give a reason of 3 to 500 characters (for example “network failure”).' };
  try {
    if (!(await zoomSession(batchId, sessionId)) || !uuid.safeParse(occurrenceId).success) {
      return { success: false, error: 'Class not found.' };
    }
    const ctx = await zoomAttendanceStore.getOccurrenceContext(occurrenceId);
    if (!ctx || ctx.liveSessionId !== sessionId) return { success: false, error: 'Class not found.' };
    const ok = await overrideAttendance(batchId, occurrenceId, parsed.data.studentId, parsed.data.status, reason, authz.userId);
    if (!ok) return { success: false, error: 'That student has no attendance record for this class.' };
    revalidate(batchId, sessionId);
    return { success: true };
  } catch {
    return { success: false, error: 'Saving the override failed.' };
  }
}

export async function exportAttendanceCsvAction(
  batchId: string,
  sessionId: string
): Promise<Result<{ csvContent: string; filename: string; rowCount: number }>> {
  const authz = await requireAdmin();
  if (!authz.ok) return { success: false, error: authz.error };
  try {
    const session = await zoomSession(batchId, sessionId);
    if (!session) return { success: false, error: 'Live session not found.' };
    const rows = await listAttendanceForExport(batchId, sessionId);
    if (rows.length === 0) return { success: false, error: 'No attendance has been recorded for this session yet.' };
    const slug = session.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'live-session';
    return { success: true, data: { csvContent: attendanceCsv(rows), filename: `attendance-${slug}.csv`, rowCount: rows.length } };
  } catch {
    return { success: false, error: 'Exporting attendance failed.' };
  }
}

/** Largest CSV accepted (characters); a 1,000-person class export is well under 200 KB. */
const MAX_CSV_CHARS = 2_000_000;

const CSV_ERRORS: Record<string, string> = {
  empty: 'The file is empty.',
  no_participant_table: 'This does not look like a Zoom participant export: no columns for email, join time and leave time.',
  no_valid_rows: 'No row in the file has a join and leave time that could be read.',
  too_many_rows: 'The file has too many rows for one class.',
  cancelled: 'This class was cancelled, so attendance cannot be imported.',
  not_ended: 'This class has not ended yet.',
  outside_class_time: 'Nobody in this file was in the class at its scheduled time. Check the file is the export for this class date.'
};

/**
 * CSV import fallback: attendance for one class from Zoom's participant export, when the automatic fetch fails.
 * Replaces Zoom- or CSV-recorded rows for the class; manual overrides are kept.
 */
export async function importAttendanceCsvAction(
  batchId: string,
  sessionId: string,
  occurrenceId: string,
  csvText: string
): Promise<Result> {
  const authz = await requireAdmin();
  if (!authz.ok) return { success: false, error: authz.error };
  if (typeof csvText !== 'string' || csvText.length > MAX_CSV_CHARS) return { success: false, error: 'The file is too large.' };
  try {
    if (!(await zoomSession(batchId, sessionId)) || !uuid.safeParse(occurrenceId).success) {
      return { success: false, error: 'Class not found.' };
    }
    const ctx = await zoomAttendanceStore.getOccurrenceContext(occurrenceId);
    if (!ctx || ctx.liveSessionId !== sessionId || ctx.batchId !== batchId) return { success: false, error: 'Class not found.' };
    const parsed = parseZoomParticipantsCsv(csvText);
    if (!parsed.ok) return { success: false, error: CSV_ERRORS[parsed.error] };
    const outcome = await importClassAttendanceCsv(ctx, parsed.participants, { store: zoomAttendanceStore, now: new Date() });
    if (!outcome.ok) return { success: false, error: CSV_ERRORS[outcome.code] };
    revalidate(batchId, sessionId);
    const notes = [
      outcome.unmatched > 0 ? `${outcome.unmatched} ${outcome.unmatched === 1 ? 'person' : 'people'} in the file matched no registered student (listed on the class page to assign or ignore)` : null,
      parsed.skippedRows > 0 ? `${parsed.skippedRows} ${parsed.skippedRows === 1 ? 'row was' : 'rows were'} skipped (no readable times)` : null
    ].filter(Boolean);
    return {
      success: true,
      message: `Imported: ${outcome.joined} of ${outcome.students} students joined.${notes.length ? ` ${notes.join('; ')}.` : ''}`
    };
  } catch {
    return { success: false, error: 'Importing the file failed.' };
  }
}

const unmatchedSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('assign'), studentId: z.number().int().positive() }),
  z.object({ kind: z.literal('ignore') }),
  z.object({ kind: z.literal('restore') })
]);

const UNMATCHED_ERRORS = {
  not_found: 'That participant is no longer listed for this class.',
  already_resolved: 'Someone already dealt with this participant. Reload the page to see what was done.',
  student_not_in_class: 'That student had no Zoom registration for this class.'
} as const;

/** Unmatched participant (plan D-9): assign to a registered student of the class, ignore, or put an ignored one back. */
export async function resolveUnmatchedAction(
  batchId: string,
  sessionId: string,
  occurrenceId: string,
  unmatchedId: string,
  decision: { kind: string; studentId?: number }
): Promise<Result<{ status?: string }>> {
  const authz = await requireAdmin();
  if (!authz.ok) return { success: false, error: authz.error };
  const parsed = unmatchedSchema.safeParse(decision);
  if (!parsed.success) return { success: false, error: 'Choose a student.' };
  try {
    if (!(await zoomSession(batchId, sessionId)) || !uuid.safeParse(occurrenceId).success || !uuid.safeParse(unmatchedId).success) {
      return { success: false, error: 'Class not found.' };
    }
    const result = await resolveUnmatchedParticipant(batchId, sessionId, occurrenceId, unmatchedId, parsed.data, authz.userId);
    if (!result.ok) return { success: false, error: UNMATCHED_ERRORS[result.code] };
    revalidate(batchId, sessionId);
    return { success: true, data: { status: result.status } };
  } catch {
    return { success: false, error: 'Saving failed.' };
  }
}
