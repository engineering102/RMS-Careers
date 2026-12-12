// INTEGRATION tier: runs only via `test:int` against the guarded TEST_DATABASE_URL (see setup-int.ts).
// The Zoom join route's decisions (live-attendance plan, Phase 2): a student of the batch is forwarded to their own
// ticket's link; everyone else, and every unusual state, is told why instead.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  db,
  batches,
  colleges,
  programs,
  students,
  enrollments,
  batchLiveSessions,
  liveSessionZoomSeries,
  liveSessionOccurrences,
  liveSessionRegistrants
} from '@rms/db';
import { and, eq, inArray } from 'drizzle-orm';
import { resolveZoomJoin } from '@/lib/db/queries/live-join';
import { getPublishedLiveSessions, getZoomSessionStates } from '@/lib/db/queries/live-sessions';

describe('Zoom join resolution (real SQL)', { timeout: 90000 }, () => {
  const stamp = Date.now().toString();
  const suffix = stamp.slice(-6);
  // Monday 14 Dec 2026, 18:50 IST: ten minutes before the 19:00 class.
  const NOW = new Date('2026-12-14T13:20:00Z');
  const LINK = (n: number) => `https://us06web.zoom.us/w/9${suffix}0${n}?tk=ticket-${n}`;
  let collegeId: string;
  let programId: number;
  let batchId: string;
  let otherBatchId: string;
  let sessionId: string;
  let manualId: string;
  let seriesId: string;
  // [registered, waiting for registration, enrolled in the other batch only, completed]
  let ids: number[] = [];

  beforeAll(async () => {
    const [college] = await db.insert(colleges).values({ name: `ZJ College ${stamp}`, code: `ZJ_${suffix}` }).returning();
    collegeId = college.id;
    const [program] = await db
      .insert(programs)
      .values({ name: `ZJ Program ${stamp}`, code: `ZJ_P_${suffix}`, collegeId, status: 'active' })
      .returning();
    programId = program.id;
    const created = await db
      .insert(batches)
      .values([
        { name: `ZJ ${stamp}`, programId, collegeId, status: 'active' },
        { name: `ZJ other ${stamp}`, programId, collegeId, status: 'active' }
      ])
      .returning();
    [batchId, otherBatchId] = [created[0].id, created[1].id];
    const people = await db
      .insert(students)
      .values([1, 2, 3, 4].map((n) => ({ collegeId, fullName: `Join Student ${n}`, email: `zj-${suffix}-${n}@example.test` })))
      .returning({ id: students.id });
    ids = people.map((p) => p.id);
    await db.insert(enrollments).values([
      { studentId: ids[0], programId, batchId, status: 'active' },
      { studentId: ids[1], programId, batchId, status: 'confirmed' },
      { studentId: ids[2], programId, batchId: otherBatchId, status: 'active' },
      { studentId: ids[3], programId, batchId, status: 'completed' }
    ]);

    const [session] = await db
      .insert(batchLiveSessions)
      .values({
        batchId,
        title: `ZJ Zoom ${stamp}`,
        meetingUrl: null,
        deliveryMode: 'zoom_managed',
        zoomHostUser: 'host@example.test',
        recurrenceDays: [1, 3, 5],
        startTime: '19:00',
        durationMinutes: 60,
        startsOn: '2026-12-14',
        endsOn: '2026-12-25',
        isPublished: true
      })
      .returning({ id: batchLiveSessions.id });
    sessionId = session.id;
    const [manual] = await db
      .insert(batchLiveSessions)
      .values({ batchId, title: `ZJ Manual ${stamp}`, meetingUrl: 'https://zoom.us/j/1234567890', recurrenceDays: [2], startTime: '10:00', durationMinutes: 60, isPublished: true })
      .returning({ id: batchLiveSessions.id });
    manualId = manual.id;

    const [series] = await db
      .insert(liveSessionZoomSeries)
      .values({ liveSessionId: sessionId, zoomMeetingId: `9${suffix}01`, firstDate: '2026-12-14', lastDate: '2026-12-25', occurrenceCount: 6 })
      .returning({ id: liveSessionZoomSeries.id });
    seriesId = series.id;
    await db.insert(liveSessionOccurrences).values(
      ['2026-12-14', '2026-12-16', '2026-12-18', '2026-12-21', '2026-12-23', '2026-12-25'].map((classDate, i) => ({
        liveSessionId: sessionId,
        seriesId,
        classDate,
        zoomOccurrenceId: String(1797800000000 + i)
      }))
    );
    await db.insert(liveSessionRegistrants).values([
      { seriesId, studentId: ids[0], batchId, zoomRegistrantId: 'zr-1', joinUrl: LINK(1) },
      { seriesId, studentId: ids[3], batchId, zoomRegistrantId: 'zr-4', joinUrl: LINK(4) }
    ]);
  });

  afterAll(async () => {
    await db.delete(batchLiveSessions).where(inArray(batchLiveSessions.batchId, [batchId, otherBatchId]));
    await db.delete(enrollments).where(inArray(enrollments.studentId, ids));
    await db.delete(students).where(inArray(students.id, ids));
    await db.delete(batches).where(inArray(batches.id, [batchId, otherBatchId]));
    await db.delete(programs).where(eq(programs.id, programId));
    await db.delete(colleges).where(eq(colleges.id, collegeId));
  });

  it('forwards a registered student to their own Zoom link', async () => {
    expect(await resolveZoomJoin(ids[0], sessionId, NOW)).toEqual({ kind: 'zoom', url: LINK(1) });
  });

  it('tells an enrolled student without a ticket to try again shortly', async () => {
    expect(await resolveZoomJoin(ids[1], sessionId, NOW)).toEqual({ kind: 'notice', batchId, notice: 'not_registered' });
  });

  it('gives the same not-found to other batches, pasted-link sessions and unknown ids', async () => {
    expect(await resolveZoomJoin(ids[2], sessionId, NOW)).toEqual({ kind: 'not_found' });
    expect(await resolveZoomJoin(ids[0], manualId, NOW)).toEqual({ kind: 'not_found' });
    expect(await resolveZoomJoin(ids[0], '00000000-0000-4000-8000-000000000000', NOW)).toEqual({ kind: 'not_found' });
  });

  it('keeps a completed student out, even with a ticket', async () => {
    expect(await resolveZoomJoin(ids[3], sessionId, NOW)).toEqual({ kind: 'notice', batchId, notice: 'read_only' });
  });

  it('reports a cancelled class, and the end of the schedule', async () => {
    await db
      .update(liveSessionOccurrences)
      .set({ status: 'cancelled' })
      .where(and(eq(liveSessionOccurrences.liveSessionId, sessionId), eq(liveSessionOccurrences.classDate, '2026-12-14')));
    expect(await resolveZoomJoin(ids[0], sessionId, NOW)).toEqual({ kind: 'notice', batchId, notice: 'cancelled', date: '2026-12-14' });
    expect(await resolveZoomJoin(ids[0], sessionId, new Date('2026-12-26T06:00:00Z'))).toEqual({ kind: 'notice', batchId, notice: 'ended' });
  });

  it('lists Zoom sessions for the calendar without any link, with this student’s state', async () => {
    const sessions = await getPublishedLiveSessions(batchId);
    const zoom = sessions.find((s) => s.id === sessionId);
    expect(zoom).toMatchObject({ deliveryMode: 'zoom_managed', meetingUrl: null });
    expect(sessions.find((s) => s.id === manualId)).toMatchObject({ deliveryMode: 'manual_link', meetingUrl: 'https://zoom.us/j/1234567890' });

    const mine = await getZoomSessionStates(ids[0], [sessionId], '2026-12-14');
    expect(mine.get(sessionId)).toEqual({ registered: true, cancelledDates: ['2026-12-14'] });
    const waiting = await getZoomSessionStates(ids[1], [sessionId], '2026-12-14');
    expect(waiting.get(sessionId)?.registered).toBe(false);
    expect(JSON.stringify([...mine.values(), ...sessions])).not.toMatch(/\/w\//);
  });
});
