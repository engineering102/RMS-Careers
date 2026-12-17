import { describe, it, expect } from 'vitest';
import { buildStudentAttendance, minutesNeeded, type AttendanceOccurrenceInput } from '@/lib/live/student-attendance';
import { buildLiveCalendar } from '@/lib/live/live-calendar-data';
import type { StudentLiveSession } from '@/lib/db/queries/live-sessions';

// Classes at 19:00 IST (13:30 UTC), 60 minutes. Mon 14 Dec 2026 .. Fri 18 Dec 2026.
const SESSION = { id: 's1', title: 'DSA live', startTime: '19:00', durationMinutes: 60, attendanceThresholdPercent: 60 };
const OTHER = { id: 's2', title: 'Projects live', startTime: '10:00', durationMinutes: 90, attendanceThresholdPercent: 50 };
const occ = (id: string, classDate: string, status: string, sessionId = 's1', thresholdPercent: number | null = 60): AttendanceOccurrenceInput => ({
  id,
  sessionId,
  classDate,
  status,
  thresholdPercent
});
// Registered on Sun 13 Dec.
const REGISTERED = new Map([
  ['s1', new Date('2026-12-13T06:00:00Z')],
  ['s2', new Date('2026-12-13T06:00:00Z')]
]);

describe('buildStudentAttendance', () => {
  it('lists ended classes newest first with status and minutes, and counts the percentage without excused', () => {
    const view = buildStudentAttendance({
      sessions: [SESSION],
      occurrences: [occ('o1', '2026-12-14', 'held'), occ('o2', '2026-12-15', 'held'), occ('o3', '2026-12-16', 'held')],
      rows: [
        { occurrenceId: 'o1', status: 'present', minutesAttended: 58 },
        { occurrenceId: 'o2', status: 'absent', minutesAttended: 20 },
        { occurrenceId: 'o3', status: 'excused', minutesAttended: 0 }
      ],
      registeredSince: REGISTERED,
      now: new Date('2026-12-17T06:00:00Z')
    });
    expect(view.classes.map((c) => [c.classDate, c.state, c.minutesAttended])).toEqual([
      ['2026-12-16', 'excused', 0],
      ['2026-12-15', 'absent', 20],
      ['2026-12-14', 'present', 58]
    ]);
    expect(view.overall).toEqual({ present: 1, absent: 1, excused: 1, percent: 50 });
    expect(view.sessions).toEqual([
      { sessionId: 's1', title: 'DSA live', thresholdPercent: 60, durationMinutes: 60, present: 1, absent: 1, excused: 1, percent: 50 }
    ]);
    expect(view.classes[0].minutesNeeded).toBe(36);
  });

  it('leaves out classes that have not ended, including one in progress', () => {
    const view = buildStudentAttendance({
      sessions: [SESSION],
      occurrences: [occ('o1', '2026-12-14', 'held'), occ('o2', '2026-12-15', 'scheduled')],
      rows: [{ occurrenceId: 'o1', status: 'present', minutesAttended: 60 }],
      registeredSince: REGISTERED,
      // 15 Dec, 19:30 IST: the class is half way.
      now: new Date('2026-12-15T14:00:00Z')
    });
    expect(view.classes.map((c) => c.occurrenceId)).toEqual(['o1']);
  });

  it('shows cancelled, not held and still-recording classes after registration, without counting them', () => {
    const view = buildStudentAttendance({
      sessions: [SESSION],
      occurrences: [
        occ('o0', '2026-12-11', 'scheduled'),
        occ('o1', '2026-12-14', 'cancelled'),
        occ('o2', '2026-12-15', 'no_data'),
        occ('o3', '2026-12-16', 'scheduled')
      ],
      rows: [],
      registeredSince: REGISTERED,
      now: new Date('2026-12-17T06:00:00Z')
    });
    expect(view.classes.map((c) => [c.occurrenceId, c.state])).toEqual([
      ['o3', 'recording'],
      ['o2', 'not_held'],
      ['o1', 'cancelled']
    ]);
    expect(view.overall).toEqual({ present: 0, absent: 0, excused: 0, percent: null });
  });

  it('never marks a student absent for classes before they joined or held without them', () => {
    const view = buildStudentAttendance({
      sessions: [SESSION],
      occurrences: [occ('o1', '2026-12-14', 'held'), occ('o2', '2026-12-15', 'cancelled')],
      rows: [],
      // Registered after both classes ended.
      registeredSince: new Map([['s1', new Date('2026-12-16T06:00:00Z')]]),
      now: new Date('2026-12-17T06:00:00Z')
    });
    expect(view.classes).toEqual([]);
    expect(view.sessions).toEqual([]);
  });

  it('keeps sessions apart and uses each class’s snapshotted threshold', () => {
    const view = buildStudentAttendance({
      sessions: [SESSION, OTHER],
      occurrences: [occ('o1', '2026-12-14', 'held', 's1', 75), occ('p1', '2026-12-14', 'held', 's2', null)],
      rows: [
        { occurrenceId: 'o1', status: 'absent', minutesAttended: 40 },
        { occurrenceId: 'p1', status: 'present', minutesAttended: 90 }
      ],
      registeredSince: REGISTERED,
      now: new Date('2026-12-17T06:00:00Z')
    });
    expect(view.classes.map((c) => [c.sessionId, c.minutesNeeded])).toEqual([
      ['s1', 45],
      ['s2', 45]
    ]);
    expect(view.sessions.map((s) => [s.sessionId, s.percent])).toEqual([
      ['s1', 0],
      ['s2', 100]
    ]);
    expect(view.overall.percent).toBe(50);
  });
});

describe('minutesNeeded', () => {
  it('rounds up to the whole minute that meets the threshold', () => {
    expect(minutesNeeded(60, 60)).toBe(36);
    expect(minutesNeeded(45, 60)).toBe(27);
    expect(minutesNeeded(50, 75)).toBe(38);
  });
});

describe('calendar events carry the student’s attendance', () => {
  it('sets the state and minutes on the matching day, and nothing elsewhere', () => {
    const zoom: StudentLiveSession = {
      id: 's1',
      title: 'DSA live',
      description: null,
      meetingUrl: null,
      deliveryMode: 'zoom_managed',
      joiningInstructions: null,
      recurrenceDays: [1, 2, 3, 4, 5],
      startTime: '19:00',
      durationMinutes: 60,
      startsOn: '2026-12-14',
      endsOn: '2026-12-31'
    };
    const now = new Date('2026-12-16T06:00:00Z');
    const { classes } = buildStudentAttendance({
      sessions: [SESSION],
      occurrences: [occ('o1', '2026-12-14', 'held')],
      rows: [{ occurrenceId: 'o1', status: 'present', minutesAttended: 55 }],
      registeredSince: REGISTERED,
      now
    });
    const calendar = buildLiveCalendar([zoom], { view: 'week', anchor: '2026-12-14', now, isReadOnly: false, attendance: classes });
    const byDate = new Map(calendar.events.map((e) => [e.date, e]));
    expect(byDate.get('2026-12-14')).toMatchObject({ attendance: 'present', attendanceMinutes: 55 });
    expect(byDate.get('2026-12-15')).toMatchObject({ attendance: null, attendanceMinutes: null });
  });
});
