import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
// INTEGRATION tier: runs only via `test:int` against the guarded TEST_DATABASE_URL (see setup-int.ts).
// Zoom-managed live sessions (migration 0007): the real database store driven by the sync service, with a fake
// Zoom client (no Zoom call is made). Also checks the 0007 CHECK constraints.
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
import { zoomLiveStore, getZoomSessionStatuses } from '../db/queries/zoom-live';
import { syncZoomSession, cancelZoomClassDate, deleteZoomSessionMeetings } from '../zoom/live-sync';
import type { ZoomClient } from '../zoom/client';

describe('Zoom-managed live sessions on the test database', { timeout: 90000 }, () => {
  const stamp = Date.now().toString();
  const suffix = stamp.slice(-6);
  // 2026-12-14 (Monday) 12:00 IST
  const NOW = new Date('2026-12-14T06:30:00Z');
  let collegeId: string;
  let programId: number;
  let batchId: string;
  let sessionId: string;
  const studentIds: number[] = [];
  const zoomCalls: string[] = [];

  const client: ZoomClient = {
    getUser: async () => ({ type: 2, status: 'active' }),
    createRecurringMeeting: async (_host, spec) => {
      zoomCalls.push(`create:${spec.recurrence.end_times}`);
      return { id: `9${suffix}01`, occurrences: [{ occurrence_id: '1797800000000', start_time: '2026-12-14T13:30:00Z' }] };
    },
    deleteMeeting: async (id) => {
      zoomCalls.push(`delete:${id}`);
    },
    deleteOccurrence: async (id, occ) => {
      zoomCalls.push(`deleteOcc:${id}:${occ}`);
    },
    addRegistrant: async (_m, p) => {
      zoomCalls.push('register');
      return { registrantId: `zr-${p.email}`, joinUrl: `https://zoom.us/w/9${suffix}01?tk=${p.email.length}` };
    },
    cancelRegistrant: async () => {
      zoomCalls.push('cancel');
    },
    listPastInstances: async () => [],
    listPastParticipants: async () => ({ segments: [], calls: 1 })
  };

  beforeAll(async () => {
    const [college] = await db.insert(colleges).values({ name: `ZL College ${stamp}`, code: `ZL_${suffix}` }).returning();
    collegeId = college.id;
    const [program] = await db
      .insert(programs)
      .values({ name: `ZL Program ${stamp}`, code: `ZL_P_${suffix}`, collegeId, status: 'active' })
      .returning();
    programId = program.id;
    const [batch] = await db.insert(batches).values({ name: `ZL ${stamp}`, programId, collegeId, status: 'active' }).returning();
    batchId = batch.id;
    const created = await db
      .insert(students)
      .values([1, 2, 3].map((n) => ({ collegeId, fullName: `Zoom Student ${n}`, email: `zl-${suffix}-${n}@example.test` })))
      .returning({ id: students.id });
    studentIds.push(...created.map((s) => s.id));
    await db.insert(enrollments).values(studentIds.slice(0, 2).map((studentId) => ({ studentId, programId, batchId, status: 'active' as const })));
    const [session] = await db
      .insert(batchLiveSessions)
      .values({
        batchId,
        title: `ZL Session ${stamp}`,
        meetingUrl: null,
        deliveryMode: 'zoom_managed',
        zoomHostUser: 'host@example.test',
        recurrenceDays: [1, 2, 3, 4, 5, 6],
        startTime: '19:00',
        durationMinutes: 60,
        startsOn: '2026-12-14',
        endsOn: '2026-12-26'
      })
      .returning({ id: batchLiveSessions.id });
    sessionId = session.id;
  });

  afterAll(async () => {
    await db.delete(batchLiveSessions).where(eq(batchLiveSessions.batchId, batchId)); // cascades to series, occurrences, registrants
    await db.delete(enrollments).where(eq(enrollments.batchId, batchId));
    await db.delete(students).where(inArray(students.id, studentIds));
    await db.delete(batches).where(eq(batches.id, batchId));
    await db.delete(programs).where(eq(programs.id, programId));
    await db.delete(colleges).where(eq(colleges.id, collegeId));
  });

  it('enforces the delivery-mode CHECK constraints', async () => {
    const base = { batchId, title: 'bad', recurrenceDays: [1], startTime: '19:00', durationMinutes: 60 };
    await expect(db.insert(batchLiveSessions).values({ ...base, deliveryMode: 'zoom_managed', meetingUrl: null })).rejects.toThrow();
    await expect(db.insert(batchLiveSessions).values({ ...base, deliveryMode: 'manual_link', meetingUrl: null })).rejects.toThrow();
    await expect(
      db.insert(batchLiveSessions).values({ ...base, deliveryMode: 'zoom_managed', zoomHostUser: 'h@example.test', attendanceThresholdPercent: 0 })
    ).rejects.toThrow();
  });

  it('creates the series, its occurrences and a ticket per enrolled student', async () => {
    const outcome = await syncZoomSession(sessionId, { client, store: zoomLiveStore, now: NOW, budget: { calls: 50 } });
    expect(outcome).toMatchObject({ seriesCreated: 1, registered: 2, error: null, pending: false });
    expect(zoomCalls[0]).toBe('create:12'); // Mon–Sat from 14 to 26 Dec

    const occurrences = await db.select().from(liveSessionOccurrences).where(eq(liveSessionOccurrences.liveSessionId, sessionId));
    expect(occurrences).toHaveLength(12);
    expect(occurrences.find((o) => o.classDate === '2026-12-14')?.zoomOccurrenceId).toBe('1797800000000');

    const [series] = await db.select().from(liveSessionZoomSeries).where(eq(liveSessionZoomSeries.liveSessionId, sessionId));
    const regs = await db.select().from(liveSessionRegistrants).where(eq(liveSessionRegistrants.seriesId, series.id));
    expect(regs.map((r) => r.studentId).sort()).toEqual(studentIds.slice(0, 2).sort());

    const [session] = await db.select().from(batchLiveSessions).where(eq(batchLiveSessions.id, sessionId));
    expect(session.zoomSyncError).toBeNull();
    expect(session.zoomSyncedAt).not.toBeNull();
  });

  it('is idempotent, then follows enrolment changes', async () => {
    zoomCalls.length = 0;
    const again = await syncZoomSession(sessionId, { client, store: zoomLiveStore, now: NOW, budget: { calls: 50 } });
    expect(again).toMatchObject({ seriesCreated: 0, registered: 0, cancelled: 0 });
    expect(zoomCalls).toEqual([]);

    // Student 1 leaves, student 3 joins.
    await db.update(enrollments).set({ status: 'cancelled' }).where(and(eq(enrollments.batchId, batchId), eq(enrollments.studentId, studentIds[0])));
    await db.insert(enrollments).values({ studentId: studentIds[2], programId, batchId, status: 'active' });
    const changed = await syncZoomSession(sessionId, { client, store: zoomLiveStore, now: NOW, budget: { calls: 50 } });
    expect(changed).toMatchObject({ registered: 1, cancelled: 1 });

    const status = (await getZoomSessionStatuses([sessionId], '2026-12-14')).get(sessionId)!;
    expect(status).toMatchObject({ seriesCount: 1, scheduledClasses: 12, registeredStudents: 2 });
    expect(JSON.stringify(status)).not.toMatch(/zoom\.us|@/);
  });

  it('cancels one class date and shows it as cancelled', async () => {
    expect(await cancelZoomClassDate(sessionId, '2026-12-14', { client, store: zoomLiveStore, now: NOW })).toEqual({ ok: true });
    expect(await cancelZoomClassDate(sessionId, '2026-12-14', { client, store: zoomLiveStore, now: NOW })).toEqual({
      ok: false,
      error: 'already_cancelled'
    });
    const status = (await getZoomSessionStatuses([sessionId], '2026-12-14')).get(sessionId)!;
    expect(status.cancelledDates).toEqual(['2026-12-14']);
    expect(status.scheduledClasses).toBe(11);
  });

  it('marks every series deleted when the session’s meetings are removed', async () => {
    expect(await deleteZoomSessionMeetings(sessionId, { client, store: zoomLiveStore })).toEqual({ ok: true });
    const series = await db.select().from(liveSessionZoomSeries).where(eq(liveSessionZoomSeries.liveSessionId, sessionId));
    expect(series.every((s) => s.status === 'deleted')).toBe(true);
  });
});
