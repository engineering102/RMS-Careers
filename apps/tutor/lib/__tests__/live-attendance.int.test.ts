// INTEGRATION tier: runs only via `test:int` against the guarded TEST_DATABASE_URL (see setup-int.ts).
// Tutor live attendance (live-attendance plan Phase 3): Zoom-managed sessions and their attendance are readable and
// correctable only inside the tutor's own batches.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  db,
  batches,
  colleges,
  programs,
  students,
  users,
  batchLiveSessions,
  liveSessionZoomSeries,
  liveSessionOccurrences,
  liveAttendance
} from '@rms/db';
import { and, eq, inArray } from 'drizzle-orm';
import { tutorScope } from '@rms/academic/scope';
import { getBatchLiveSessions } from '@rms/academic/tutor/live';
import {
  getTutorAttendanceSession,
  getTutorClassAttendance,
  getTutorSessionAttendance,
  overrideTutorAttendance
} from '@rms/academic/tutor/attendance';

describe('tutor live attendance on the test database', { timeout: 120000 }, () => {
  const stamp = Date.now().toString();
  const suffix = stamp.slice(-6);
  let collegeId: string;
  let programId: number;
  let mine: string;
  let other: string;
  let userId: string;
  const studentIds: number[] = [];
  const sessions: Record<'mine' | 'other', { id: string; occurrenceId: string }> = {} as never;

  async function zoomSessionWithClass(batchId: string, key: 'mine' | 'other') {
    const [s] = await db
      .insert(batchLiveSessions)
      .values({
        batchId,
        title: `TA ${key} ${stamp}`,
        meetingUrl: null,
        deliveryMode: 'zoom_managed',
        zoomHostUser: 'host@example.test',
        recurrenceDays: [2],
        startTime: '19:00',
        durationMinutes: 60,
        startsOn: '2026-12-15',
        endsOn: '2026-12-29',
        isPublished: true
      })
      .returning({ id: batchLiveSessions.id });
    const [series] = await db
      .insert(liveSessionZoomSeries)
      .values({ liveSessionId: s.id, zoomMeetingId: `7${suffix}${key === 'mine' ? 1 : 2}`, firstDate: '2026-12-15', lastDate: '2026-12-29', occurrenceCount: 3 })
      .returning({ id: liveSessionZoomSeries.id });
    const occ = await db
      .insert(liveSessionOccurrences)
      .values([
        { liveSessionId: s.id, seriesId: series.id, classDate: '2026-12-15', zoomOccurrenceId: `${suffix}1`, status: 'held', thresholdPercent: 60 },
        { liveSessionId: s.id, seriesId: series.id, classDate: '2026-12-22', zoomOccurrenceId: `${suffix}2`, status: 'scheduled' }
      ])
      .returning({ id: liveSessionOccurrences.id, classDate: liveSessionOccurrences.classDate });
    const held = occ.find((x) => x.classDate === '2026-12-15')!;
    await db.insert(liveAttendance).values([
      { occurrenceId: held.id, studentId: studentIds[0], batchId, minutesAttended: 55, status: 'present', source: 'zoom' },
      { occurrenceId: held.id, studentId: studentIds[1], batchId, minutesAttended: 12, status: 'absent', source: 'zoom' }
    ]);
    sessions[key] = { id: s.id, occurrenceId: held.id };
  }

  beforeAll(async () => {
    const [college] = await db.insert(colleges).values({ name: `TA College ${stamp}`, code: `TA_${suffix}` }).returning();
    collegeId = college.id;
    const [program] = await db.insert(programs).values({ name: `TA Program ${stamp}`, code: `TA_P_${suffix}`, collegeId, status: 'active' }).returning();
    programId = program.id;
    const created = await db
      .insert(batches)
      .values([
        { name: `TA mine ${stamp}`, programId, collegeId, status: 'active' },
        { name: `TA other ${stamp}`, programId, collegeId, status: 'active' }
      ])
      .returning({ id: batches.id });
    [mine, other] = created.map((b) => b.id);
    const [user] = await db
      .insert(users)
      .values({ email: `ta-tutor-${suffix}@example.test`, name: 'TA Tutor', passwordHash: 'not-a-real-hash' })
      .returning({ id: users.id });
    userId = user.id;
    const st = await db
      .insert(students)
      .values([1, 2].map((n) => ({ collegeId, fullName: `TA Student ${n}`, email: `ta-${suffix}-${n}@example.test` })))
      .returning({ id: students.id });
    studentIds.push(...st.map((s) => s.id));
    await zoomSessionWithClass(mine, 'mine');
    await zoomSessionWithClass(other, 'other');
  });

  afterAll(async () => {
    await db.delete(batchLiveSessions).where(inArray(batchLiveSessions.batchId, [mine, other])); // cascades
    await db.delete(students).where(inArray(students.id, studentIds));
    await db.delete(users).where(eq(users.id, userId));
    await db.delete(batches).where(inArray(batches.id, [mine, other]));
    await db.delete(programs).where(eq(programs.id, programId));
    await db.delete(colleges).where(eq(colleges.id, collegeId));
  });

  const scope = () => tutorScope([mine]);

  it('lists Zoom-managed sessions without a join link', async () => {
    const list = await getBatchLiveSessions(db, scope(), mine);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ deliveryMode: 'zoom_managed', meetingUrl: null, zoomHostUser: 'host@example.test', attendanceThresholdPercent: 60 });
    expect(await getBatchLiveSessions(db, scope(), other)).toEqual([]);
  });

  it('reads per-session and per-class attendance of an assigned batch only', async () => {
    const { classes, students: summary } = await getTutorSessionAttendance(db, scope(), mine, sessions.mine.id, '2026-12-20');
    expect(classes.map((c) => [c.classDate, c.status, c.present, c.absent])).toEqual([['2026-12-15', 'held', 1, 1]]);
    expect(summary.map((s) => [s.fullName, s.statuses])).toEqual([
      ['TA Student 1', ['present']],
      ['TA Student 2', ['absent']]
    ]);
    const detail = await getTutorClassAttendance(db, scope(), mine, sessions.mine.id, sessions.mine.occurrenceId);
    expect(detail?.rows.map((r) => r.minutesAttended)).toEqual([55, 12]);
    expect(JSON.stringify(detail)).not.toMatch(/zoom\.us|7\d{6}[12]/);

    // The other batch's session and class, even when named with the assigned batch's id.
    expect(await getTutorAttendanceSession(db, scope(), other, sessions.other.id)).toBeNull();
    expect(await getTutorAttendanceSession(db, scope(), mine, sessions.other.id)).toBeNull();
    expect(await getTutorClassAttendance(db, scope(), mine, sessions.mine.id, sessions.other.occurrenceId)).toBeNull();
  });

  it('lets the tutor override with a reason, recording who did it, but never in another batch', async () => {
    expect(
      await overrideTutorAttendance(db, scope(), {
        batchId: mine,
        sessionId: sessions.mine.id,
        occurrenceId: sessions.mine.occurrenceId,
        studentId: studentIds[1],
        status: 'excused',
        reason: '  Power cut in the hostel  ',
        userId
      })
    ).toEqual({ ok: true });
    const [row] = await db
      .select()
      .from(liveAttendance)
      .where(and(eq(liveAttendance.occurrenceId, sessions.mine.occurrenceId), eq(liveAttendance.studentId, studentIds[1])));
    expect(row).toMatchObject({ status: 'excused', source: 'manual', overrideReason: 'Power cut in the hostel', overriddenByUserId: userId, minutesAttended: 12 });

    const foreign = { sessionId: sessions.other.id, occurrenceId: sessions.other.occurrenceId, studentId: studentIds[1], status: 'present' as const, reason: 'Trying', userId };
    expect(await overrideTutorAttendance(db, scope(), { ...foreign, batchId: other })).toEqual({ ok: false, code: 'not_found' });
    expect(await overrideTutorAttendance(db, scope(), { ...foreign, batchId: mine })).toEqual({ ok: false, code: 'not_found' });
    const [untouched] = await db
      .select({ status: liveAttendance.status, source: liveAttendance.source })
      .from(liveAttendance)
      .where(and(eq(liveAttendance.occurrenceId, sessions.other.occurrenceId), eq(liveAttendance.studentId, studentIds[1])));
    expect(untouched).toEqual({ status: 'absent', source: 'zoom' });
  });
});
