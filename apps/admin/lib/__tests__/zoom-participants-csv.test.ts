import { describe, it, expect, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { parseZoomParticipantsCsv, parseZoomTime } from '../live/zoom-participants-csv';
import { importClassAttendanceCsv } from '../zoom/attendance-sync';
import type { OccurrenceContext, ZoomAttendanceStore } from '../db/queries/zoom-attendance';

// A Zoom web-portal export: meeting summary block, blank line, then the participant table (times in IST).
const EXPORT = [
  '﻿Meeting ID,Topic,Start Time,End Time,User Email,Duration (Minutes),Participants',
  '"900 1234 5678","DSA","12/15/2026 06:58:10 PM","12/15/2026 08:05:00 PM","host@rms.test",67,4',
  '',
  'Name (Original Name),User Email,Join Time,Leave Time,Duration (Minutes),Guest,Recording Consent',
  'Host,host@rms.test,12/15/2026 06:58:10 PM,12/15/2026 08:05:00 PM,67,No,',
  '"Ravi, K",Ravi@Example.test,12/15/2026 07:02:00 PM,12/15/2026 07:40:00 PM,38,No,',
  'Ravi K,ravi@example.test,12/15/2026 07:45:00 PM,12/15/2026 08:10:00 PM,25,No,',
  'Asha,asha@example.test,12/15/2026 07:00:00 PM,12/15/2026 07:20:00 PM,20,No,',
  'Guest,,12/15/2026 07:10:00 PM,12/15/2026 07:30:00 PM,20,Yes,',
  'Broken,b@example.test,not a time,12/15/2026 07:30:00 PM,0,No,'
].join('\r\n');

describe('parseZoomTime', () => {
  it('reads Zoom’s formats as IST', () => {
    expect(parseZoomTime('12/15/2026 07:02:00 PM')).toBe('2026-12-15T13:32:00.000Z');
    expect(parseZoomTime('12/15/2026 12:05 AM')).toBe('2026-12-14T18:35:00.000Z');
    expect(parseZoomTime('2026-12-15 19:02:00')).toBe('2026-12-15T13:32:00.000Z');
    expect(parseZoomTime('2026-12-15T19:02')).toBe('2026-12-15T13:32:00.000Z');
  });

  it('rejects anything else', () => {
    for (const bad of ['', 'yesterday', '02/31/2026 07:00 PM', '13/01/2026 07:00 PM', '12/15/2026 13:00 PM', '2026-12-15 24:00']) {
      expect(parseZoomTime(bad)).toBeNull();
    }
  });
});

describe('parseZoomParticipantsCsv', () => {
  it('finds the participant table under the summary block and keeps only name, email and times', () => {
    const result = parseZoomParticipantsCsv(EXPORT);
    expect(result).toEqual({
      ok: true,
      skippedRows: 1,
      participants: [
        { email: 'host@rms.test', name: 'Host', joinTime: '2026-12-15T13:28:10.000Z', leaveTime: '2026-12-15T14:35:00.000Z' },
        { email: 'ravi@example.test', name: 'Ravi, K', joinTime: '2026-12-15T13:32:00.000Z', leaveTime: '2026-12-15T14:10:00.000Z' },
        { email: 'ravi@example.test', name: 'Ravi K', joinTime: '2026-12-15T14:15:00.000Z', leaveTime: '2026-12-15T14:40:00.000Z' },
        { email: 'asha@example.test', name: 'Asha', joinTime: '2026-12-15T13:30:00.000Z', leaveTime: '2026-12-15T13:50:00.000Z' },
        { email: null, name: 'Guest', joinTime: '2026-12-15T13:40:00.000Z', leaveTime: '2026-12-15T14:00:00.000Z' }
      ]
    });
  });

  it('explains files it cannot use', () => {
    expect(parseZoomParticipantsCsv('  ')).toEqual({ ok: false, error: 'empty' });
    expect(parseZoomParticipantsCsv('Name,Email\nA,a@b.test')).toEqual({ ok: false, error: 'no_participant_table' });
    expect(parseZoomParticipantsCsv('Name,Email,Join Time,Leave Time\nA,a@b.test,x,y')).toEqual({ ok: false, error: 'no_valid_rows' });
  });
});

describe('importClassAttendanceCsv', () => {
  // Tue 15 Dec 2026, 19:00–20:00 IST.
  const ctx: OccurrenceContext = {
    id: 'occ',
    liveSessionId: 'sess',
    batchId: 'batch',
    seriesId: 'series',
    zoomMeetingId: '900',
    classDate: '2026-12-15',
    status: 'scheduled',
    occurrenceThreshold: null,
    startTime: '19:00',
    durationMinutes: 60,
    sessionThreshold: 60,
    zoomHostUser: 'host@rms.test'
  };
  const tickets = [1, 2, 3].map((studentId) => ({
    studentId,
    batchId: 'batch',
    zoomRegistrantId: `r${studentId}`,
    status: 'active' as const,
    createdAt: new Date('2026-12-01T00:00:00Z'),
    cancelledAt: null
  }));

  function fakeStore() {
    const saved: unknown[] = [];
    const marks: unknown[] = [];
    const unmatched: unknown[] = [];
    const store = {
      listSeriesTickets: vi.fn(async () => tickets),
      listSeriesTicketEmails: vi.fn(async () => [
        { zoomRegistrantId: 'r1', email: 'ravi@example.test' },
        { zoomRegistrantId: 'r2', email: 'asha@example.test' },
        { zoomRegistrantId: 'r3', email: 'meera@example.test' }
      ]),
      saveClassAttendance: vi.fn(async (_id: string, rows: unknown, source: string) => {
        saved.push({ rows, source });
      }),
      saveUnmatchedParticipants: vi.fn(async (_id: string, people: unknown, source: string) => {
        unmatched.push({ people, source });
      }),
      markOccurrence: vi.fn(async (_id: string, result: unknown) => {
        marks.push(result);
      })
    };
    return { store: store as unknown as ZoomAttendanceStore, saved, marks, unmatched };
  }
  const AFTER = new Date('2026-12-15T15:00:00Z');
  const parsed = parseZoomParticipantsCsv(EXPORT);
  const participants = parsed.ok ? parsed.participants : [];

  it('matches rows by registered email, merges a student’s two visits, and saves as csv', async () => {
    const { store, saved, marks, unmatched } = fakeStore();
    expect(await importClassAttendanceCsv(ctx, participants, { store, now: AFTER })).toEqual({ ok: true, students: 3, joined: 2, unmatched: 1 });
    expect(unmatched).toEqual([
      {
        source: 'csv',
        people: [
          {
            key: 'n:guest',
            displayName: 'Guest',
            email: null,
            minutes: 20,
            firstJoinAt: new Date('2026-12-15T13:40:00Z'),
            lastLeaveAt: new Date('2026-12-15T14:00:00Z')
          }
        ]
      }
    ]);
    const { rows, source } = saved[0] as { rows: Array<{ studentId: number; minutesAttended: number; status: string }>; source: string };
    expect(source).toBe('csv');
    expect(rows.map((r) => [r.studentId, r.minutesAttended, r.status])).toEqual([
      [1, 53, 'present'], // 19:02–19:40 and 19:45–20:00 (clipped)
      [2, 20, 'absent'],
      [3, 0, 'absent']
    ]);
    expect(marks).toEqual([{ status: 'held', thresholdPercent: 60, syncError: null }]);
  });

  it('refuses a file for another date, a class that has not ended, and a cancelled class', async () => {
    const { store, saved } = fakeStore();
    const otherDay = participants.map((p) => ({ ...p, joinTime: p.joinTime.replace('12-15', '12-16'), leaveTime: p.leaveTime.replace('12-15', '12-16') }));
    expect(await importClassAttendanceCsv(ctx, otherDay, { store, now: AFTER })).toEqual({ ok: false, code: 'outside_class_time' });
    expect(await importClassAttendanceCsv(ctx, participants, { store, now: new Date('2026-12-15T14:00:00Z') })).toEqual({ ok: false, code: 'not_ended' });
    expect(await importClassAttendanceCsv({ ...ctx, status: 'cancelled' }, participants, { store, now: AFTER })).toEqual({ ok: false, code: 'cancelled' });
    expect(saved).toEqual([]);
  });
});
