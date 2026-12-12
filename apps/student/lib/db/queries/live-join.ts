import 'server-only';

import { db, batchLiveSessions, enrollments, liveSessionOccurrences, liveSessionRegistrants, liveSessionZoomSeries } from '@rms/db';
import { and, eq } from 'drizzle-orm';
import { istDateOf, parseZoomMeetingUrl } from '@rms/academic/live-sessions';
import { nextHeldClass, pickJoinTicket } from '@rms/academic/live-zoom';
import { enrollmentGrantsAccess } from '@/lib/db/access-policy';

/** Why a student was not forwarded to Zoom; shown as a notice on the batch's Live lectures page. */
export type JoinNotice = 'not_registered' | 'cancelled' | 'ended' | 'read_only' | 'unavailable';
export const JOIN_NOTICES: readonly JoinNotice[] = ['not_registered', 'cancelled', 'ended', 'read_only', 'unavailable'];

export type JoinOutcome =
  /** Forward to the student's personal Zoom link. The URL is a secret: never log it or send it anywhere else. */
  | { kind: 'zoom'; url: string }
  /** Back to the batch's Live lectures page with a notice; `date` is the cancelled class, for 'cancelled'. */
  | { kind: 'notice'; batchId: string; notice: JoinNotice; date?: string }
  /** Unknown, unpublished or not Zoom-managed session, or the student is not in its batch (same answer, no probing). */
  | { kind: 'not_found' };

/**
 * Decides where /live/join/<sessionId> sends a signed-in student (live-attendance plan, Phase 2). The link is the same
 * for every class and every Zoom series; the personal Zoom link behind it is looked up on each click.
 */
export async function resolveZoomJoin(studentId: number, sessionId: string, now: Date): Promise<JoinOutcome> {
  if (!studentId || !sessionId || !process.env.POSTGRES_URL) return { kind: 'not_found' };

  const [session] = await db
    .select({
      batchId: batchLiveSessions.batchId,
      deliveryMode: batchLiveSessions.deliveryMode,
      isPublished: batchLiveSessions.isPublished,
      recurrenceDays: batchLiveSessions.recurrenceDays,
      startTime: batchLiveSessions.startTime,
      durationMinutes: batchLiveSessions.durationMinutes,
      startsOn: batchLiveSessions.startsOn,
      endsOn: batchLiveSessions.endsOn
    })
    .from(batchLiveSessions)
    .where(eq(batchLiveSessions.id, sessionId))
    .limit(1);
  if (!session || !session.isPublished || session.deliveryMode !== 'zoom_managed') return { kind: 'not_found' };

  const [enrollment] = await db
    .select({ status: enrollments.status })
    .from(enrollments)
    .where(
      and(
        eq(enrollments.studentId, studentId),
        eq(enrollments.batchId, session.batchId),
        enrollmentGrantsAccess({ includeCompleted: true })
      )
    )
    .limit(1);
  if (!enrollment) return { kind: 'not_found' };
  const batchId = session.batchId;
  if (enrollment.status === 'completed') return { kind: 'notice', batchId, notice: 'read_only' };

  const [cancelledRows, tickets] = await Promise.all([
    db
      .select({ classDate: liveSessionOccurrences.classDate })
      .from(liveSessionOccurrences)
      .where(and(eq(liveSessionOccurrences.liveSessionId, sessionId), eq(liveSessionOccurrences.status, 'cancelled'))),
    db
      .select({
        seriesFirstDate: liveSessionZoomSeries.firstDate,
        seriesLastDate: liveSessionZoomSeries.lastDate,
        seriesStatus: liveSessionZoomSeries.status,
        ticketStatus: liveSessionRegistrants.status,
        joinUrl: liveSessionRegistrants.joinUrl
      })
      .from(liveSessionRegistrants)
      .innerJoin(liveSessionZoomSeries, eq(liveSessionZoomSeries.id, liveSessionRegistrants.seriesId))
      .where(and(eq(liveSessionZoomSeries.liveSessionId, sessionId), eq(liveSessionRegistrants.studentId, studentId)))
  ]);

  const { next, skippedCancelled } = nextHeldClass(session, now, cancelledRows.map((r) => r.classDate));
  if (skippedCancelled) return { kind: 'notice', batchId, notice: 'cancelled', date: skippedCancelled };
  if (!next) return { kind: 'notice', batchId, notice: 'ended' };

  const url = pickJoinTicket(tickets, istDateOf(now));
  if (!url) return { kind: 'notice', batchId, notice: 'not_registered' };
  const checked = parseZoomMeetingUrl(url);
  if (!checked.ok) return { kind: 'notice', batchId, notice: 'unavailable' };
  return { kind: 'zoom', url: checked.url };
}
