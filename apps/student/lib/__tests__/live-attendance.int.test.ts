// INTEGRATION tier: runs only via `test:int` against the guarded TEST_DATABASE_URL (see setup-int.ts).
// A student's own live-class attendance (live-attendance plan D-4): their rows only, this batch only, published
// Zoom-managed sessions only.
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
  liveAttendance,
  liveSessionZoomSeries,
  liveSessionOccurrences,
  liveSessionRegistrants
} from '@rms/db';
import { eq, inArray } from 'drizzle-orm';
import { getStudentAttendance } from '@/lib/db/queries/live-attendance';

describe('student attendance (real SQL)', { timeout: 90000 }, () => {
  const stamp = Date.now().toString();
  const suffix = stamp.slice(-6);
  // Thursday 17 Dec 2026, 11:30 IST.
  const NOW = new Date('2026-12-17T06:00:00Z');
  const TODAY = '2026-12-17';
  let collegeId: string;
  let programId: number;
  let batchId: string;
  let otherBatchId: string;
  let ids: number[] = [];

  beforeAll(async () => {
    const [college] = await db.insert(colleges).values({ name: `SA College ${stamp}`, code: `SA_${suffix}` }).returning();
    collegeId = college.id;
    const [program] = await db
      .insert(programs)
      .values({ name: `SA Program ${stamp}`, code: `SA_P_${suffix}`, collegeId, status: 'active' })
      .returning();
    programId = program.id;
    const created = await db
      .insert(batches)
      .values([
        { name: `SA ${stamp}`, programId, collegeId, status: 'active' },
        { name: `SA other ${stamp}`, programId, collegeId, status: 'active' }
      ])
      .returning();
    [batchId, otherBatchId] = [created[0].id, created[1].id];
    const people = await db
      .insert(students)
      .values([1, 2].map((n) => ({ collegeId, fullName: `Attendance Student ${n}`, email: `sa-${suffix}-${n}@example.test` })))
      .returning({ id: students.id });
    ids = people.map((p) => p.id);
    await db.insert(enrollments).values(ids.map((studentId) => ({ studentId, programId, batchId, status: 'active' as const })));

    const base = { meetingUrl: null, deliveryMode: 'zoom_managed', zoomHostUser: 'host@example.test', recurrenceDays: [1, 2, 3], startTime: '19:00', durationMinutes: 60, startsOn: '2026-12-14', endsOn: '2026-12-31' };
    const sessions = await db
      .insert(batchLiveSessions)
      .values([
        { ...base, batchId, title: `SA Zoom ${stamp}`, isPublished: true },
        { ...base, batchId, title: `SA Draft ${stamp}`, isPublished: false },
        { ...base, batchId: otherBatchId, title: `SA Other ${stamp}`, isPublished: true }
      ])
      .returning({ id: batchLiveSessions.id });

    for (const [index, s] of sessions.entries()) {
      const [series] = await db
        .insert(liveSessionZoomSeries)
        .values({ liveSessionId: s.id, zoomMeetingId: `8${suffix}${index}`, firstDate: '2026-12-14', lastDate: '2026-12-30', occurrenceCount: 9 })
        .returning({ id: liveSessionZoomSeries.id });
      const sessionBatch = index === 2 ? otherBatchId : batchId;
      const occurrences = await db
        .insert(liveSessionOccurrences)
        .values(
          (['2026-12-14', '2026-12-15', '2026-12-16'] as const).map((classDate, i) => ({
            liveSessionId: s.id,
            seriesId: series.id,
            classDate,
            status: i < 2 ? 'held' : 'scheduled',
            thresholdPercent: i < 2 ? 60 : null
          }))
        )
        .returning({ id: liveSessionOccurrences.id });
      await db.insert(liveSessionRegistrants).values(
        ids.map((studentId, n) => ({
          seriesId: series.id,
          studentId,
          batchId: sessionBatch,
          zoomRegistrantId: `sa-${suffix}-${index}-${n}`,
          joinUrl: `https://us06web.zoom.us/w/8${suffix}?tk=t${index}${n}`,
          createdAt: new Date('2026-12-13T06:00:00Z')
        }))
      );
      await db.insert(liveAttendance).values([
        { occurrenceId: occurrences[0].id, studentId: ids[0], batchId: sessionBatch, minutesAttended: 55, status: 'present', source: 'zoom' },
        { occurrenceId: occurrences[1].id, studentId: ids[0], batchId: sessionBatch, minutesAttended: 10, status: 'absent', source: 'zoom' },
        { occurrenceId: occurrences[0].id, studentId: ids[1], batchId: sessionBatch, minutesAttended: 0, status: 'absent', source: 'zoom' },
        {
          occurrenceId: occurrences[1].id,
          studentId: ids[1],
          batchId: sessionBatch,
          minutesAttended: 0,
          status: 'excused',
          source: 'manual',
          overrideReason: 'Medical leave, private note'
        }
      ]);
    }
  });

  afterAll(async () => {
    await db.delete(batchLiveSessions).where(inArray(batchLiveSessions.batchId, [batchId, otherBatchId]));
    await db.delete(enrollments).where(inArray(enrollments.studentId, ids));
    await db.delete(students).where(inArray(students.id, ids));
    await db.delete(batches).where(inArray(batches.id, [batchId, otherBatchId]));
    await db.delete(programs).where(eq(programs.id, programId));
    await db.delete(colleges).where(eq(colleges.id, collegeId));
  });

  it('returns only this student’s classes in this batch’s published Zoom sessions', async () => {
    const view = await getStudentAttendance(ids[0], batchId, NOW, TODAY);
    expect(view.sessions.map((s) => s.title)).toEqual([`SA Zoom ${stamp}`]);
    expect(view.classes.map((c) => [c.classDate, c.state, c.minutesAttended])).toEqual([
      ['2026-12-16', 'recording', null],
      ['2026-12-15', 'absent', 10],
      ['2026-12-14', 'present', 55]
    ]);
    expect(view.overall).toEqual({ present: 1, absent: 1, excused: 0, percent: 50 });
  });

  it('gives another student their own statuses, and never override reasons or links', async () => {
    const view = await getStudentAttendance(ids[1], batchId, NOW, TODAY);
    expect(view.overall).toEqual({ present: 0, absent: 1, excused: 1, percent: 0 });
    const json = JSON.stringify(view);
    expect(json).not.toMatch(/Medical leave|zoom\.us|sa-\d/);
  });

  it('returns nothing for a batch the rows do not belong to', async () => {
    const view = await getStudentAttendance(ids[0], '00000000-0000-4000-8000-000000000000', NOW, TODAY);
    expect(view.classes).toEqual([]);
  });
});
