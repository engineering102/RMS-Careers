'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { db } from '@rms/db';
import { overrideTutorAttendance } from '@rms/academic/tutor/attendance';
import { getTutorContext } from '@/lib/db/tutor-context';
import { logTutorEvent } from '@/lib/observability';

/**
 * Tutor override of one student's attendance for one class (live-attendance plan D-5), with a required reason.
 * Authorization is the tutor's scope: a class of another batch is "not found".
 */
const inputSchema = z.object({
  batchId: z.string().uuid(),
  sessionId: z.string().uuid(),
  occurrenceId: z.string().uuid(),
  studentId: z.number().int().positive(),
  status: z.enum(['present', 'absent', 'excused']),
  reason: z.string().max(1000)
});

export type TutorOverrideActionInput = z.infer<typeof inputSchema>;
export type TutorOverrideActionResult = { success: true; message: string } | { success: false; error: string };

const ERRORS = {
  unauthorized: 'Your session has ended. Sign in again to continue.',
  invalid_input: 'Choose a status and try again.',
  invalid_reason: 'Give a reason of 3 to 500 characters (for example “network failure”).',
  not_found: 'This class is not available to you.',
  no_record: 'That student has no attendance record for this class.',
  failed: 'The change could not be saved. Please try again.'
} as const;

export async function overrideAttendanceAction(input: TutorOverrideActionInput): Promise<TutorOverrideActionResult> {
  const tutor = await getTutorContext();
  if (!tutor) return { success: false, error: ERRORS.unauthorized };
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: ERRORS.invalid_input };

  try {
    const result = await overrideTutorAttendance(db, tutor.scope, { ...parsed.data, userId: tutor.userId });
    if (!result.ok) {
      logTutorEvent({ evt: 'tutor.attendance_override', outcome: 'rejected', code: result.code, tutorId: tutor.tutorId });
      if (result.code === 'not_found') {
        logTutorEvent({ evt: 'tutor.authz_denied', resource: 'live_class', id: parsed.data.occurrenceId, tutorId: tutor.tutorId });
      }
      return { success: false, error: ERRORS[result.code] };
    }
    logTutorEvent({ evt: 'tutor.attendance_override', outcome: 'ok', status: parsed.data.status, tutorId: tutor.tutorId });
    const { batchId, sessionId, occurrenceId } = parsed.data;
    try {
      revalidatePath(`/batches/${batchId}/live/${sessionId}/attendance`);
      revalidatePath(`/batches/${batchId}/live/${sessionId}/attendance/${occurrenceId}`);
    } catch {
      // Revalidation is best-effort; the saved change stands.
    }
    return { success: true, message: `Marked ${parsed.data.status}. This change is kept when attendance is fetched from Zoom again.` };
  } catch (error) {
    console.error('[tutor-attendance] override failed:', error instanceof Error ? error.name : 'unknown');
    return { success: false, error: ERRORS.failed };
  }
}
