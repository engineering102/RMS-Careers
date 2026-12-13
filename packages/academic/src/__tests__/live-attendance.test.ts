import { describe, it, expect } from 'vitest';
import {
  attendedMinutes,
  attendancePercent,
  classHasEnded,
  classStateLabel,
  formatClassDate,
  formatIstClock,
  classStartOf,
  computeClassAttendance,
  instancesForDate,
  statusFromMinutes,
  ticketsForClass,
  validateOverrideReason,
  type TicketAtClass
} from '../live-attendance';

// Class on Mon 14 Dec 2026, 19:00–20:00 IST = 13:30–14:30 UTC.
const START = classStartOf('2026-12-14', '19:00');
const at = (hhmm: string) => new Date(`2026-12-14T${hhmm}:00Z`);
const seg = (join: string, leave: string) => ({ joinTime: at(join), leaveTime: at(leave) });

describe('attendedMinutes', () => {
  it('starts at 19:00 IST', () => {
    expect(START.toISOString()).toBe('2026-12-14T13:30:00.000Z');
  });

  it('clips time before the start and after the end', () => {
    expect(attendedMinutes([seg('13:20', '14:40')], START, 60)).toBe(60);
    expect(attendedMinutes([seg('13:20', '13:29')], START, 60)).toBe(0);
  });

  it('adds reconnect segments and merges overlaps (two devices are not counted twice)', () => {
    expect(attendedMinutes([seg('13:30', '13:50'), seg('14:00', '14:15')], START, 60)).toBe(35);
    expect(attendedMinutes([seg('13:30', '14:00'), seg('13:45', '14:10'), seg('13:35', '13:40')], START, 60)).toBe(40);
    expect(attendedMinutes([], START, 60)).toBe(0);
  });
});

describe('statusFromMinutes', () => {
  it('is present from exactly the threshold share', () => {
    expect(statusFromMinutes(36, 60, 60)).toBe('present');
    expect(statusFromMinutes(35, 60, 60)).toBe('absent');
    expect(statusFromMinutes(45, 90, 50)).toBe('present');
  });
});

describe('instancesForDate', () => {
  it('matches Zoom instances by their IST start date', () => {
    const instances = [
      { uuid: 'a', startTime: '2026-12-14T13:25:00Z' },
      { uuid: 'b', startTime: '2026-12-14T19:00:00Z' }, // 00:30 IST on the 15th
      { uuid: 'c', startTime: '2026-12-14T13:50:00Z' } // host restarted the meeting
    ];
    expect(instancesForDate(instances, '2026-12-14').map((i) => i.uuid)).toEqual(['a', 'c']);
  });
});

const ticket = (studentId: number, overrides: Partial<TicketAtClass> = {}): TicketAtClass => ({
  studentId,
  batchId: 'b1',
  zoomRegistrantId: `r${studentId}`,
  status: 'active',
  createdAt: new Date('2026-12-01T00:00:00Z'),
  cancelledAt: null,
  ...overrides
});

describe('ticketsForClass', () => {
  const end = new Date(START.getTime() + 60 * 60_000);
  it('counts students who held a ticket while the class ran', () => {
    const counted = ticketsForClass(
      [
        ticket(1),
        ticket(2, { createdAt: at('15:00') }), // registered after the class
        ticket(3, { status: 'cancelled', cancelledAt: at('10:00') }), // left before
        ticket(4, { status: 'cancelled', cancelledAt: at('16:00') }) // left after
      ],
      START,
      end
    );
    expect(counted.map((t) => t.studentId)).toEqual([1, 4]);
  });
});

describe('computeClassAttendance', () => {
  it('builds one row per counted student and counts walk-ins but not the host', () => {
    const { rows, unmatchedParticipants } = computeClassAttendance({
      tickets: [ticket(1), ticket(2), ticket(3)],
      segments: [
        { registrantId: 'r1', email: 'a@x.test', joinTime: '2026-12-14T13:28:00Z', leaveTime: '2026-12-14T14:35:00Z' },
        { registrantId: 'r2', email: 'b@x.test', joinTime: '2026-12-14T13:30:00Z', leaveTime: '2026-12-14T13:50:00Z' },
        { registrantId: 'r2', email: 'b@x.test', joinTime: '2026-12-14T13:55:00Z', leaveTime: '2026-12-14T14:05:00Z' },
        { registrantId: null, email: 'Host@RMS.test', joinTime: '2026-12-14T13:20:00Z', leaveTime: '2026-12-14T14:40:00Z' },
        { registrantId: null, email: 'guest@x.test', joinTime: '2026-12-14T13:40:00Z', leaveTime: '2026-12-14T14:00:00Z' }
      ],
      classStart: START,
      durationMinutes: 60,
      thresholdPercent: 60,
      hostEmail: 'host@rms.test'
    });
    expect(rows).toEqual([
      { studentId: 1, batchId: 'b1', minutesAttended: 60, firstJoinAt: at('13:28'), lastLeaveAt: at('14:35'), status: 'present' },
      { studentId: 2, batchId: 'b1', minutesAttended: 30, firstJoinAt: at('13:30'), lastLeaveAt: at('14:05'), status: 'absent' },
      { studentId: 3, batchId: 'b1', minutesAttended: 0, firstJoinAt: null, lastLeaveAt: null, status: 'absent' }
    ]);
    expect(unmatchedParticipants).toBe(1);
  });

  it('lists each unmatched person once, by email, then registrant id, then name, with clipped minutes', () => {
    const { unmatched } = computeClassAttendance({
      tickets: [ticket(1)],
      segments: [
        { registrantId: null, email: 'Guest@X.test', name: 'Guest', joinTime: '2026-12-14T13:20:00Z', leaveTime: '2026-12-14T13:50:00Z' },
        { registrantId: null, email: 'guest@x.test', name: 'Guest (phone)', joinTime: '2026-12-14T14:00:00Z', leaveTime: '2026-12-14T14:10:00Z' },
        { registrantId: 'stale', email: null, name: 'Old ticket', joinTime: '2026-12-14T13:30:00Z', leaveTime: '2026-12-14T13:35:00Z' },
        { registrantId: null, email: null, name: ' Tablet ', joinTime: '2026-12-14T13:30:00Z', leaveTime: '2026-12-14T13:40:00Z' },
        { registrantId: null, email: null, joinTime: '2026-12-14T13:45:00Z', leaveTime: '2026-12-14T13:46:00Z' },
        { registrantId: null, email: 'host@rms.test', name: 'Host', joinTime: '2026-12-14T13:20:00Z', leaveTime: '2026-12-14T14:40:00Z' }
      ],
      classStart: START,
      durationMinutes: 60,
      thresholdPercent: 60,
      hostEmail: 'host@rms.test'
    });
    expect(unmatched.map((u) => [u.key, u.displayName, u.email, u.minutes])).toEqual([
      ['e:guest@x.test', 'Guest', 'guest@x.test', 30], // 19:00–19:20 (clipped) + 19:30–19:40
      ['r:stale', 'Old ticket', null, 5],
      ['n:tablet', 'Tablet', null, 10],
      ['t:2026-12-14T13:45:00.000Z|2026-12-14T13:46:00.000Z', 'Unknown participant', null, 1]
    ]);
    expect(unmatched[0].firstJoinAt).toEqual(at('13:20'));
    expect(unmatched[0].lastLeaveAt).toEqual(at('14:10'));
  });
});

describe('attendancePercent and override reasons', () => {
  it('leaves excused classes out', () => {
    expect(attendancePercent(['present', 'absent', 'excused', 'present'])).toBe(67);
    expect(attendancePercent(['excused'])).toBeNull();
    expect(attendancePercent([])).toBeNull();
  });

  it('requires a short reason', () => {
    expect(validateOverrideReason('  network failure ')).toBe('network failure');
    expect(validateOverrideReason('ok')).toBeNull();
    expect(validateOverrideReason('x'.repeat(501))).toBeNull();
  });
});

describe('display helpers', () => {
  it('formats IST class dates and clock times independently of the server zone', () => {
    expect(formatClassDate('2026-12-14')).toBe('Mon, 14 Dec 2026');
    expect(formatIstClock(new Date('2026-12-14T13:32:00Z'))).toBe('19:02');
    expect(formatIstClock(null)).toBe('–');
  });

  it('knows when a class has ended and labels its state', () => {
    expect(classHasEnded('2026-12-14', '19:00', 60, new Date('2026-12-14T14:29:00Z'))).toBe(false);
    expect(classHasEnded('2026-12-14', '19:00', 60, new Date('2026-12-14T14:30:00Z'))).toBe(true);
    expect(classStateLabel('held', true)).toBe('Held');
    expect(classStateLabel('no_data', true)).toBe('Not held on Zoom');
    expect(classStateLabel('scheduled', true)).toBe('Waiting for Zoom');
    expect(classStateLabel('scheduled', false)).toBe('Upcoming');
  });
});
