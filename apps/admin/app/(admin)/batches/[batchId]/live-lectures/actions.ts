'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireAdmin } from '@/lib/authz';
import {
  getBatchById,
  getBatchLiveSession,
  createLiveSession,
  updateLiveSession,
  setLiveSessionPublished,
  deleteLiveSession,
  zoomLiveStore
} from '@/lib/db/queries';
import { getZoomClient } from '@/lib/zoom/client';
import { cancelZoomClassDate, checkZoomHost, deleteZoomSessionMeetings, syncZoomSession, type SyncOutcome } from '@/lib/zoom/live-sync';
import { liveSessionSchema, type LiveSessionFormInput } from './schema';

type ActionResult =
  | { success: true; message?: string }
  | { success: false; error: string; fieldErrors?: Record<string, string[] | undefined> };

const uuid = z.string().uuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Zoom calls one admin click may spend; the scheduled job finishes anything left. */
const INTERACTIVE_ZOOM_BUDGET = 60;

/** Plain-language messages for the short codes stored in zoom_sync_error and returned by the Zoom helpers. */
const ZOOM_MESSAGES: Record<string, string> = {
  zoom_not_configured: 'Zoom is not connected yet. Add the Zoom credentials to the admin Worker first.',
  zoom_auth_failed: 'Zoom refused the RMS credentials. Check the Server-to-Server OAuth app is active.',
  zoom_rate_limited: 'Zoom asked us to slow down. The rest will be done by the next automatic run.',
  zoom_unavailable: 'Zoom is not responding right now. Try again in a few minutes.',
  zoom_not_found: 'Zoom could not find that meeting or user.',
  zoom_bad_request: 'Zoom rejected the request.',
  zoom_request_failed: 'The Zoom request failed.',
  host_not_found: 'That email is not a user in the RMS Zoom account.',
  host_not_licensed: 'That Zoom user has no paid licence. Registration needs a licensed host.',
  host_inactive: 'That Zoom user is not active.',
  registration_failed: 'Zoom rejected some students (usually an invalid email). The others were registered.',
  sync_failed: 'Syncing with Zoom failed.',
  in_past: 'Only future classes can be cancelled.',
  not_found: 'There is no class on that date.',
  already_cancelled: 'That class is already cancelled.'
};
const zoomMessage = (code: string) => ZOOM_MESSAGES[code] ?? 'Syncing with Zoom failed.';

function revalidate(batchId: string) {
  try {
    revalidatePath(`/batches/${batchId}/live-lectures`);
  } catch {
    // Safe fallback in test or CLI execution
  }
}

async function guard(batchId: string, sessionId?: string): Promise<{ ok: true; userId: string } | { ok: false; error: string }> {
  const authz = await requireAdmin();
  if (!authz.ok) return { ok: false, error: authz.error };
  if (!uuid.safeParse(batchId).success || (sessionId !== undefined && !uuid.safeParse(sessionId).success)) {
    return { ok: false, error: 'Invalid request.' };
  }
  if (!(await getBatchById(batchId))) return { ok: false, error: 'Batch not found.' };
  return { ok: true, userId: authz.userId };
}

function validation(input: LiveSessionFormInput) {
  const parsed = liveSessionSchema.safeParse(input);
  if (parsed.success) return { ok: true as const, data: parsed.data };
  return {
    ok: false as const,
    result: {
      success: false as const,
      error: parsed.error.errors[0]?.message || 'Check the highlighted fields.',
      fieldErrors: parsed.error.flatten().fieldErrors
    }
  };
}

function describeSync(o: SyncOutcome): string {
  const parts: string[] = [];
  if (o.seriesCreated) parts.push('Zoom meeting created');
  if (o.registered) parts.push(`${o.registered} ${o.registered === 1 ? 'student' : 'students'} registered`);
  if (o.cancelled) parts.push(`${o.cancelled} ${o.cancelled === 1 ? 'registration' : 'registrations'} cancelled`);
  if (o.pending) parts.push('the rest will be done by the next automatic run');
  return parts.length ? `${parts.join('; ')}.` : 'Already in step with Zoom.';
}

export async function createLiveSessionAction(batchId: string, input: LiveSessionFormInput): Promise<ActionResult> {
  try {
    const g = await guard(batchId);
    if (!g.ok) return { success: false, error: g.error };
    const v = validation(input);
    if (!v.ok) return v.result;

    if (v.data.deliveryMode === 'manual_link') {
      await createLiveSession(batchId, v.data, g.userId);
      revalidate(batchId);
      return { success: true };
    }

    const client = getZoomClient();
    if (!client) return { success: false, error: zoomMessage('zoom_not_configured') };
    const hostError = await checkZoomHost(client, v.data.zoomHostUser!);
    if (hostError) return { success: false, error: zoomMessage(hostError), fieldErrors: { zoomHostUser: [zoomMessage(hostError)] } };

    const sessionId = await createLiveSession(batchId, v.data, g.userId);
    const outcome = await syncZoomSession(sessionId, {
      client,
      store: zoomLiveStore,
      now: new Date(),
      budget: { calls: INTERACTIVE_ZOOM_BUDGET }
    });
    revalidate(batchId);
    if (outcome.error && outcome.error !== 'registration_failed' && !outcome.seriesCreated) {
      return {
        success: true,
        message: `Session saved, but Zoom setup did not finish: ${zoomMessage(outcome.error)} Use “Sync with Zoom” to retry.`
      };
    }
    return { success: true, message: describeSync(outcome) };
  } catch (error) {
    console.error('Error creating live session:', error instanceof Error ? error.name : 'unknown');
    return { success: false, error: 'Failed to save the live session.' };
  }
}

export async function updateLiveSessionAction(batchId: string, sessionId: string, input: LiveSessionFormInput): Promise<ActionResult> {
  try {
    const g = await guard(batchId, sessionId);
    if (!g.ok) return { success: false, error: g.error };
    const v = validation(input);
    if (!v.ok) return v.result;
    const existing = await getBatchLiveSession(batchId, sessionId);
    if (!existing) return { success: false, error: 'Live session not found.' };

    if (existing.deliveryMode !== v.data.deliveryMode) {
      return { success: false, error: 'The delivery type of a session cannot be changed. Create a new session instead.' };
    }
    if (existing.deliveryMode === 'zoom_managed') {
      // The Zoom meetings were created from this schedule and host; changing them would need new meetings.
      const days = (a: number[]) => [...a].sort((x, y) => x - y).join(',');
      const scheduleChanged =
        days(existing.recurrenceDays) !== days(v.data.recurrenceDays) ||
        existing.startTime !== v.data.startTime ||
        existing.durationMinutes !== v.data.durationMinutes ||
        existing.startsOn !== v.data.startsOn ||
        existing.endsOn !== v.data.endsOn ||
        existing.zoomHostUser !== v.data.zoomHostUser;
      if (scheduleChanged) {
        return {
          success: false,
          error: 'The schedule and host of a Zoom-managed session are fixed. Cancel single dates, or delete the session and create a new one.'
        };
      }
    }

    if (!(await updateLiveSession(batchId, sessionId, v.data))) return { success: false, error: 'Live session not found.' };
    revalidate(batchId);
    return { success: true };
  } catch (error) {
    console.error('Error updating live session:', error instanceof Error ? error.name : 'unknown');
    return { success: false, error: 'Failed to save the live session.' };
  }
}

export async function setLiveSessionPublishedAction(batchId: string, sessionId: string, isPublished: boolean): Promise<ActionResult> {
  try {
    const g = await guard(batchId, sessionId);
    if (!g.ok) return { success: false, error: g.error };
    if (typeof isPublished !== 'boolean') return { success: false, error: 'Invalid request.' };
    if (!(await setLiveSessionPublished(batchId, sessionId, isPublished))) return { success: false, error: 'Live session not found.' };
    revalidate(batchId);
    return { success: true };
  } catch (error) {
    console.error('Error publishing live session:', error instanceof Error ? error.name : 'unknown');
    return { success: false, error: 'Failed to update the live session.' };
  }
}

export async function deleteLiveSessionAction(batchId: string, sessionId: string): Promise<ActionResult> {
  try {
    const g = await guard(batchId, sessionId);
    if (!g.ok) return { success: false, error: g.error };
    const existing = await getBatchLiveSession(batchId, sessionId);
    if (!existing) return { success: false, error: 'Live session not found.' };

    if (existing.deliveryMode === 'zoom_managed') {
      const client = getZoomClient();
      if (!client) return { success: false, error: zoomMessage('zoom_not_configured') };
      // Delete the Zoom meetings first, so none is left running without a session.
      const removed = await deleteZoomSessionMeetings(sessionId, { client, store: zoomLiveStore });
      if (!removed.ok) return { success: false, error: `Could not delete the Zoom meetings: ${zoomMessage(removed.error)}` };
    }

    if (!(await deleteLiveSession(batchId, sessionId))) return { success: false, error: 'Live session not found.' };
    revalidate(batchId);
    return { success: true };
  } catch (error) {
    console.error('Error deleting live session:', error instanceof Error ? error.name : 'unknown');
    return { success: false, error: 'Failed to delete the live session.' };
  }
}

/** "Sync with Zoom": creates a missing series and brings registrations in step with enrolments now. */
export async function syncZoomSessionAction(batchId: string, sessionId: string): Promise<ActionResult> {
  try {
    const g = await guard(batchId, sessionId);
    if (!g.ok) return { success: false, error: g.error };
    const existing = await getBatchLiveSession(batchId, sessionId);
    if (!existing || existing.deliveryMode !== 'zoom_managed') return { success: false, error: 'Live session not found.' };
    const client = getZoomClient();
    if (!client) return { success: false, error: zoomMessage('zoom_not_configured') };

    const outcome = await syncZoomSession(sessionId, {
      client,
      store: zoomLiveStore,
      now: new Date(),
      budget: { calls: INTERACTIVE_ZOOM_BUDGET }
    });
    revalidate(batchId);
    if (outcome.error) return { success: false, error: `${describeSync(outcome)} ${zoomMessage(outcome.error)}` };
    return { success: true, message: describeSync(outcome) };
  } catch (error) {
    console.error('Error syncing live session:', error instanceof Error ? error.name : 'unknown');
    return { success: false, error: 'Failed to sync with Zoom.' };
  }
}

/** Cancels one future class of a Zoom-managed session (holiday, tutor away). It no longer counts for attendance. */
export async function cancelZoomClassAction(batchId: string, sessionId: string, classDate: string): Promise<ActionResult> {
  try {
    const g = await guard(batchId, sessionId);
    if (!g.ok) return { success: false, error: g.error };
    if (!isoDate.safeParse(classDate).success) return { success: false, error: 'Invalid date.' };
    const existing = await getBatchLiveSession(batchId, sessionId);
    if (!existing || existing.deliveryMode !== 'zoom_managed') return { success: false, error: 'Live session not found.' };
    const client = getZoomClient();
    if (!client) return { success: false, error: zoomMessage('zoom_not_configured') };

    const result = await cancelZoomClassDate(sessionId, classDate, { client, store: zoomLiveStore, now: new Date() });
    if (!result.ok) return { success: false, error: zoomMessage(result.error) };
    revalidate(batchId);
    return { success: true };
  } catch (error) {
    console.error('Error cancelling class:', error instanceof Error ? error.name : 'unknown');
    return { success: false, error: 'Failed to cancel the class.' };
  }
}
