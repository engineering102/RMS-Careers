import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
// INTEGRATION tier: runs only via `test:int` against the guarded TEST_DATABASE_URL (see setup-int.ts).
// Live attendance (Phase 3): the real attendance store driven by the sync, with a fake Zoom client (no Zoom call).
vi.mock('server-only', () => ({}));

import {
  db,
  batches,
  colleges,
  programs,
  students,
  enrollments,
  batchLiveSessions,
  liveSessionOccurrences,
  liveSessionRegistrants,
  liveSessionZoomSeries,
  liveAttendance,
  users
} from '@rms/db';
import { and, eq, inArray } from 'drizzle-orm';
import { zoomLiveStore } from '../db/queries/zoom-live';
import {
  zoomAttendanceStore,
  getSessionAttendance,
  getClassAttendance,
  overrideAttendance,
  reapplyThreshold,
  listAttendanceForExport,
  listUnmatchedParticipants,
  countPendingUnmatched,
  resolveUnmatchedParticipant
} from '../db/queries/zoom-attendance';
import { syncZoomSession } from '../zoom/live-sync';
import { importClassAttendanceCsv, runAttendanceSync, syncClassAttendance } from '../zoom/attendance-sync';
import type { ZoomClient, ZoomParticipantSegment } from '../zoom/client';

describe('Live attendance on the test database', { timeout: 90000 }, () => {
  const stamp = Date.now().toString();
  const suffix = stamp.slice(-6);
  const email = (n: number) => `za-${suffix}-${n}@example.test`;
  let collegeId: string;
  let programId: number;
  let batchId: string;
  let sessionId: string;
  let adminId: string;
  const studentIds: number[] = [];
  let participants: ZoomParticipantSegment[] = [];

  // Class on Tue 15 Dec 2026, 19:00–20:00 IST = 13:30–14:30 UTC.
  const client: ZoomClient = {
    getUser: async () => ({ type: 2, status: 'active' }),
    createRecurringMeeting: async () => ({ id: `8${suffix}01`, occurrences: [] }),
    deleteMeeting: async () => {},
    deleteOccurrence: async () => {},
    addRegistrant: async (_m, p) => ({ registrantId: `zr-${p.email}`, joinUrl: `https://zoom.us/w/8${suffix}01?tk=x` }),
    cancelRegistrant: async () => {},
    listPastInstances: async () => [{ uuid: `uuid-${suffix}`, startTime: '2026-12-15T13:29:00Z' }],
    listPastParticipants: async () => ({ segments: participants, calls: 1 })
  };

  beforeAll(async () => {
    const [college] = await db.insert(colleges).values({ name: `ZA College ${stamp}`, code: `ZA_${suffix}` }).returning();
    collegeId = college.id;
    const [program] = await db.insert(programs).values({ name: `ZA Program ${stamp}`, code: `ZA_P_${suffix}`, collegeId, status: 'active' }).returning();
    programId = program.id;
    const [batch] = await db.insert(batches).values({ name: `ZA ${stamp}`, programId, collegeId, status: 'active' }).returning();
    batchId = batch.id;
    const [admin] = await db
      .insert(users)
      .values({ name: 'ZA Admin', email: `za-admin-${suffix}@example.test`, passwordHash: 'not-a-real-hash' })
      .returning({ id: users.id });
    adminId = admin.id;
    const created = await db
      .insert(students)
      .values([1, 2, 3].map((n) => ({ collegeId, fullName: `Attendance Student ${n}`, email: email(n) })))
      .returning({ id: students.id });
    studentIds.push(...created.map((s) => s.id));
    await db.insert(enrollments).values(studentIds.map((studentId) => ({ studentId, programId, batchId, status: 'active' as const })));
    const [session] = await db
      .insert(batchLiveSessions)
      .values({
        batchId,
        title: `ZA Session ${stamp}`,
        meetingUrl: null,
        deliveryMode: 'zoom_managed',
        zoomHostUser: 'host@example.test',
        attendanceThresholdPercent: 60,
        recurrenceDays: [1, 2],
        startTime: '19:00',
        durationMinutes: 60,
        startsOn: '2026-12-14',
        endsOn: '2026-12-22'
      })
      .returning({ id: batchLiveSessions.id });
    sessionId = session.id;
    // Series and tickets are created before the first class (12:00 IST on 14 Dec).
    await syncZoomSession(sessionId, { client, store: zoomLiveStore, now: new Date('2026-12-14T06:30:00Z'), budget: { calls: 20 } });
    // The store stamps tickets with the database clock; pin them to the simulated sync time so the test does not
    // depend on the real date (after 15 Dec 2026 every ticket looked newer than the classes and counted for none).
    const series = db.select({ id: liveSessionZoomSeries.id }).from(liveSessionZoomSeries).where(eq(liveSessionZoomSeries.liveSessionId, sessionId));
    await db
      .update(liveSessionRegistrants)
      .set({ createdAt: new Date('2026-12-14T06:30:00Z') })
      .where(inArray(liveSessionRegistrants.seriesId, series));
    participants = [
      { registrantId: `zr-${email(1)}`, email: email(1), joinTime: '2026-12-15T13:40:00Z', leaveTime: '2026-12-15T14:40:00Z' }, // 50 min
      { registrantId: `zr-${email(2)}`, email: email(2), joinTime: '2026-12-15T13:30:00Z', leaveTime: '2026-12-15T13:45:00Z' }, // 15 min
      { registrantId: null, email: 'host@example.test', joinTime: '2026-12-15T13:20:00Z', leaveTime: '2026-12-15T14:35:00Z' }
    ];
  });

  afterAll(async () => {
    await db.delete(batchLiveSessions).where(eq(batchLiveSessions.batchId, batchId)); // cascades to occurrences and attendance
    await db.delete(enrollments).where(eq(enrollments.batchId, batchId));
    await db.delete(students).where(inArray(students.id, studentIds));
    await db.delete(users).where(eq(users.id, adminId));
    await db.delete(batches).where(eq(batches.id, batchId));
    await db.delete(programs).where(eq(programs.id, programId));
    await db.delete(colleges).where(eq(colleges.id, collegeId));
  });

  const occurrenceOn = async (classDate: string) => {
    const [o] = await db
      .select()
      .from(liveSessionOccurrences)
      .where(and(eq(liveSessionOccurrences.liveSessionId, sessionId), eq(liveSessionOccurrences.classDate, classDate)));
    return o;
  };
  const rowOf = async (occurrenceId: string, studentId: number) => {
    const [r] = await db
      .select()
      .from(liveAttendance)
      .where(and(eq(liveAttendance.occurrenceId, occurrenceId), eq(liveAttendance.studentId, studentId)));
    return r;
  };

  it('fetches ended classes: one row per ticket holder, and no-data for a class Zoom never held', async () => {
    const summary = await runAttendanceSync(
      { client, store: zoomAttendanceStore, now: new Date('2026-12-15T15:00:00Z'), budget: { calls: 20 } },
      sessionId
    );
    expect(summary).toEqual({ classesHeld: 1, classesWaiting: 0, classesNoData: 1, errors: 0, pending: false });

    expect((await occurrenceOn('2026-12-14')).status).toBe('no_data');
    const held = await occurrenceOn('2026-12-15');
    expect(held).toMatchObject({ status: 'held', thresholdPercent: 60, syncError: null });
    const rows = await db.select().from(liveAttendance).where(eq(liveAttendance.occurrenceId, held.id));
    const byStudent = new Map(rows.map((r) => [r.studentId, r]));
    expect(rows).toHaveLength(3);
    expect(byStudent.get(studentIds[0])).toMatchObject({ minutesAttended: 50, status: 'present', source: 'zoom' });
    expect(byStudent.get(studentIds[1])).toMatchObject({ minutesAttended: 15, status: 'absent' });
    expect(byStudent.get(studentIds[2])).toMatchObject({ minutesAttended: 0, status: 'absent', firstJoinAt: null });

    // Held classes are not fetched again by the job.
    expect((await zoomAttendanceStore.listUnsyncedOccurrences('2026-12-01', '2026-12-15', sessionId)).map((o) => o.classDate)).toEqual([]);
  });

  it('keeps a manual override when attendance is fetched again, but refreshes the minutes', async () => {
    const held = await occurrenceOn('2026-12-15');
    expect(await overrideAttendance(batchId, held.id, studentIds[1], 'excused', 'Network failure', adminId)).toBe(true);
    expect(await overrideAttendance(batchId, held.id, 999999999, 'excused', 'Nobody', adminId)).toBe(false);

    participants = participants.map((p) =>
      p.registrantId === `zr-${email(2)}` ? { ...p, leaveTime: '2026-12-15T13:50:00Z' } : p
    );
    const ctx = await zoomAttendanceStore.getOccurrenceContext(held.id);
    expect(await syncClassAttendance(ctx!, { client, store: zoomAttendanceStore, now: new Date('2026-12-15T16:00:00Z'), budget: { calls: 5 } })).toBe('held');
    expect(await rowOf(held.id, studentIds[1])).toMatchObject({
      minutesAttended: 20,
      status: 'excused',
      source: 'manual',
      overrideReason: 'Network failure',
      overriddenByUserId: adminId
    });
  });

  it('recounts past classes at a new threshold without touching overrides', async () => {
    const held = await occurrenceOn('2026-12-15');
    expect(await reapplyThreshold(sessionId, 90, 60)).toBe(2); // students 1 and 3; student 2 is manual
    expect((await occurrenceOn('2026-12-15')).thresholdPercent).toBe(90);
    expect(await rowOf(held.id, studentIds[0])).toMatchObject({ status: 'absent', source: 'zoom' });
    expect(await rowOf(held.id, studentIds[1])).toMatchObject({ status: 'excused', source: 'manual' });

    expect(await reapplyThreshold(sessionId, 50, 60)).toBe(2);
    expect(await rowOf(held.id, studentIds[0])).toMatchObject({ status: 'present' });
  });

  it('reads per-session and per-class views and the export without Zoom ids or links', async () => {
    const { classes, students: summary } = await getSessionAttendance(batchId, sessionId, '2026-12-15');
    expect(classes.map((c) => [c.classDate, c.status, c.present, c.absent, c.excused])).toEqual([
      ['2026-12-14', 'no_data', 0, 0, 0],
      ['2026-12-15', 'held', 1, 1, 1]
    ]);
    expect(summary.map((s) => [s.fullName, s.statuses])).toEqual([
      ['Attendance Student 1', ['present']],
      ['Attendance Student 2', ['excused']],
      ['Attendance Student 3', ['absent']]
    ]);

    const held = await occurrenceOn('2026-12-15');
    const detail = await getClassAttendance(batchId, sessionId, held.id);
    expect(detail?.rows.map((r) => r.minutesAttended)).toEqual([50, 20, 0]);
    expect(await getClassAttendance(batchId, sessionId, '00000000-0000-4000-8000-000000000000')).toBeNull();

    const exported = await listAttendanceForExport(batchId, sessionId);
    expect(exported).toHaveLength(3);
    const everything = JSON.stringify({ classes, summary, detail, exported });
    expect(everything).not.toMatch(/zoom\.us|zr-|uuid-|8\d{6}01/);
  });

  it('imports a Zoom CSV for a class the API had no data for (matched by registered email)', async () => {
    const missed = await occurrenceOn('2026-12-14');
    expect(missed.status).toBe('no_data');
    const ctx = await zoomAttendanceStore.getOccurrenceContext(missed.id);
    const outcome = await importClassAttendanceCsv(
      ctx!,
      [
        { email: email(3), joinTime: '2026-12-14T13:30:00Z', leaveTime: '2026-12-14T14:20:00Z' }, // 50 min
        { email: email(1), joinTime: '2026-12-14T13:30:00Z', leaveTime: '2026-12-14T13:40:00Z' }, // 10 min
        { email: 'someone-else@example.test', joinTime: '2026-12-14T13:30:00Z', leaveTime: '2026-12-14T14:30:00Z' },
        { email: 'host@example.test', joinTime: '2026-12-14T13:20:00Z', leaveTime: '2026-12-14T14:35:00Z' }
      ],
      { store: zoomAttendanceStore, now: new Date('2026-12-16T09:00:00Z') }
    );
    expect(outcome).toEqual({ ok: true, students: 3, joined: 2, unmatched: 1 });
    expect(await occurrenceOn('2026-12-14')).toMatchObject({ status: 'held', thresholdPercent: 60, syncError: null }); // never held before, so the session's %
    expect(await rowOf(missed.id, studentIds[2])).toMatchObject({ minutesAttended: 50, status: 'present', source: 'csv' });
    expect(await rowOf(missed.id, studentIds[0])).toMatchObject({ minutesAttended: 10, status: 'absent', source: 'csv' });
  });

  it('lists people who matched nobody, and an admin assigns one to a student (kept when imported again)', async () => {
    const missed = await occurrenceOn('2026-12-14');
    const listed = await listUnmatchedParticipants(batchId, sessionId, missed.id);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ email: 'someone-else@example.test', minutes: 60, source: 'csv', status: 'pending', assignedStudentName: null });
    expect((await countPendingUnmatched(sessionId)).get(missed.id)).toBe(1);
    expect(await listUnmatchedParticipants(batchId, sessionId, '00000000-0000-4000-8000-000000000000')).toEqual([]);

    const otherBatch = '00000000-0000-4000-8000-000000000001';
    const assign = { kind: 'assign' as const, studentId: studentIds[0] };
    expect(await resolveUnmatchedParticipant(otherBatch, sessionId, missed.id, listed[0].id, assign, adminId)).toEqual({ ok: false, code: 'not_found' });
    expect(await resolveUnmatchedParticipant(batchId, sessionId, missed.id, listed[0].id, { kind: 'assign', studentId: 999999999 }, adminId)).toEqual({
      ok: false,
      code: 'student_not_in_class'
    });

    // Student 1 had 10 minutes of their own; with the 60 unmatched minutes they are capped at the 60-minute class.
    expect(await resolveUnmatchedParticipant(batchId, sessionId, missed.id, listed[0].id, assign, adminId)).toEqual({ ok: true, status: 'present' });
    expect(await rowOf(missed.id, studentIds[0])).toMatchObject({
      minutesAttended: 60,
      status: 'present',
      source: 'manual',
      overriddenByUserId: adminId
    });
    expect(await resolveUnmatchedParticipant(batchId, sessionId, missed.id, listed[0].id, assign, adminId)).toEqual({ ok: false, code: 'already_resolved' });
    expect(await listUnmatchedParticipants(batchId, sessionId, missed.id)).toMatchObject([{ status: 'assigned', assignedStudentName: 'Attendance Student 1' }]);
    expect((await countPendingUnmatched(sessionId)).get(missed.id)).toBeUndefined();

    // Importing the same file again keeps the decision and the added minutes.
    const ctx = await zoomAttendanceStore.getOccurrenceContext(missed.id);
    const again = await importClassAttendanceCsv(
      ctx!,
      [
        { email: email(1), joinTime: '2026-12-14T13:30:00Z', leaveTime: '2026-12-14T13:40:00Z' },
        { email: 'someone-else@example.test', joinTime: '2026-12-14T13:30:00Z', leaveTime: '2026-12-14T14:30:00Z' }
      ],
      { store: zoomAttendanceStore, now: new Date('2026-12-16T10:00:00Z') }
    );
    expect(again).toMatchObject({ ok: true, unmatched: 1 });
    expect(await rowOf(missed.id, studentIds[0])).toMatchObject({ minutesAttended: 60, status: 'present', source: 'manual' });
    expect(await listUnmatchedParticipants(batchId, sessionId, missed.id)).toMatchObject([{ status: 'assigned' }]);
  });

  it('lists a nameless-email guest from a Zoom fetch, which can be ignored and put back', async () => {
    participants = [
      ...participants,
      { registrantId: null, email: null, name: 'Guest Phone', joinTime: '2026-12-15T13:35:00Z', leaveTime: '2026-12-15T14:05:00Z' },
      { registrantId: null, email: null, name: 'Guest Phone', joinTime: '2026-12-15T14:10:00Z', leaveTime: '2026-12-15T14:20:00Z' }
    ];
    const held = await occurrenceOn('2026-12-15');
    const ctx = await zoomAttendanceStore.getOccurrenceContext(held.id);
    expect(await syncClassAttendance(ctx!, { client, store: zoomAttendanceStore, now: new Date('2026-12-15T17:00:00Z'), budget: { calls: 5 } })).toBe('held');
    const [guest] = await listUnmatchedParticipants(batchId, sessionId, held.id);
    expect(guest).toMatchObject({ displayName: 'Guest Phone', email: null, minutes: 40, source: 'zoom', status: 'pending' });

    expect(await resolveUnmatchedParticipant(batchId, sessionId, held.id, guest.id, { kind: 'restore' }, adminId)).toEqual({ ok: false, code: 'already_resolved' });
    expect(await resolveUnmatchedParticipant(batchId, sessionId, held.id, guest.id, { kind: 'ignore' }, adminId)).toEqual({ ok: true });
    expect(await resolveUnmatchedParticipant(batchId, sessionId, held.id, guest.id, { kind: 'ignore' }, adminId)).toEqual({ ok: false, code: 'already_resolved' });
    expect(await listUnmatchedParticipants(batchId, sessionId, held.id)).toMatchObject([{ status: 'ignored' }]);
    // Fetching again does not bring an ignored person back.
    expect(await syncClassAttendance(ctx!, { client, store: zoomAttendanceStore, now: new Date('2026-12-15T18:00:00Z'), budget: { calls: 5 } })).toBe('held');
    expect(await listUnmatchedParticipants(batchId, sessionId, held.id)).toMatchObject([{ status: 'ignored' }]);
    expect(await resolveUnmatchedParticipant(batchId, sessionId, held.id, guest.id, { kind: 'restore' }, adminId)).toEqual({ ok: true });
    expect(await listUnmatchedParticipants(batchId, sessionId, held.id)).toMatchObject([{ status: 'pending' }]);
  });
});
