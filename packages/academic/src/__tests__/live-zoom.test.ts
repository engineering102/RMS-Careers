import { describe, it, expect } from 'vitest';
import type { LiveSchedule } from '../live-sessions';
import {
  ZOOM_MAX_OCCURRENCES,
  ROLLOVER_REMAINING_CLASSES,
  classDates,
  planNextSeries,
  zoomWeekday,
  zoomRecurrenceFor,
  matchOccurrences,
  registrationChanges,
  zoomName,
  validateThreshold,
  nextHeldClass,
  pickJoinTicket,
} from '../live-zoom';

// 2026-12-14 is a Monday.
const monToSat = (overrides: Partial<LiveSchedule> = {}): LiveSchedule => ({
  recurrenceDays: [1, 2, 3, 4, 5, 6],
  startTime: '19:00',
  durationMinutes: 60,
  startsOn: '2026-12-14',
  endsOn: null,
  ...overrides
});

describe('classDates', () => {
  it('lists the schedule days from the later of `from` and the start date', () => {
    expect(classDates(monToSat(), '2026-12-01', 7)).toEqual([
      '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-21'
    ]);
    expect(classDates(monToSat(), '2026-12-19', 2)).toEqual(['2026-12-19', '2026-12-21']);
  });

  it('stops at the end date and at the limit', () => {
    expect(classDates(monToSat({ endsOn: '2026-12-16' }), '2026-12-01', 60)).toEqual(['2026-12-14', '2026-12-15', '2026-12-16']);
    expect(classDates(monToSat(), '2026-12-01', 60)).toHaveLength(60);
  });

  it('has no dates for an invalid schedule or a zero limit', () => {
    expect(classDates(monToSat({ recurrenceDays: [] }), '2026-12-01', 5)).toEqual([]);
    expect(classDates(monToSat(), '2026-12-01', 0)).toEqual([]);
  });
});

describe('planNextSeries', () => {
  it('plans the first series of up to 60 classes from today', () => {
    const dates = planNextSeries(monToSat(), null, '2026-12-16');
    expect(dates).toHaveLength(ZOOM_MAX_OCCURRENCES);
    expect(dates[0]).toBe('2026-12-16');
  });

  it('plans a short first series when the session ends sooner', () => {
    expect(planNextSeries(monToSat({ endsOn: '2026-12-19' }), null, '2026-12-01')).toHaveLength(6);
  });

  it('waits while the latest series has more than the rollover margin left', () => {
    const first = classDates(monToSat(), '2026-12-14', 60);
    const latest = { firstDate: first[0], lastDate: first[59] };
    expect(planNextSeries(monToSat(), latest, '2026-12-14')).toEqual([]);
  });

  it('rolls over to the day after the latest series once it runs low, with no overlap', () => {
    const first = classDates(monToSat(), '2026-12-14', 60);
    const latest = { firstDate: first[0], lastDate: first[59] };
    const today = first[60 - ROLLOVER_REMAINING_CLASSES];
    const next = planNextSeries(monToSat(), latest, today);
    expect(next).toHaveLength(60);
    expect(next[0] > latest.lastDate).toBe(true);
    expect(next[0]).toBe(classDates(monToSat(), first[59], 2)[1]);
  });

  it('plans nothing when the session is over', () => {
    const s = monToSat({ endsOn: '2026-12-19' });
    expect(planNextSeries(s, { firstDate: '2026-12-14', lastDate: '2026-12-19' }, '2026-12-18')).toEqual([]);
  });
});

describe('zoomRecurrenceFor', () => {
  it('maps ISO weekdays to Zoom numbering (Sunday = 1)', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map(zoomWeekday)).toEqual([2, 3, 4, 5, 6, 7, 1]);
  });

  it('builds a weekly recurrence that starts on the first date and ends after the planned count', () => {
    const s = monToSat({ recurrenceDays: [7, 1, 3] });
    const dates = classDates(s, '2026-12-14', 10);
    expect(zoomRecurrenceFor(s, dates, 'Batch 01 · DSA')).toEqual({
      topic: 'Batch 01 · DSA',
      start_time: '2026-12-14T19:00:00',
      timezone: 'Asia/Kolkata',
      duration: 60,
      recurrence: { type: 2, repeat_interval: 1, weekly_days: '1,2,4', end_times: 10 }
    });
  });

  it('refuses an empty or oversized series', () => {
    expect(() => zoomRecurrenceFor(monToSat(), [], 'x')).toThrow(RangeError);
    expect(() => zoomRecurrenceFor(monToSat(), classDates(monToSat(), '2026-12-14', 61).concat('2030-01-01'), 'x')).toThrow(RangeError);
  });
});

describe('matchOccurrences', () => {
  it('pairs Zoom UTC start times with IST class dates, including classes before 05:30 IST', () => {
    const map = matchOccurrences(['2026-12-14', '2026-12-15'], [
      { occurrence_id: 'a', start_time: '2026-12-14T13:30:00Z' }, // 19:00 IST on the 14th
      { occurrence_id: 'b', start_time: '2026-12-14T20:00:00Z' }, // 01:30 IST on the 15th
      { occurrence_id: 'c', start_time: '2027-01-01T13:30:00Z' } // not a planned date
    ]);
    expect([...map.entries()]).toEqual([
      ['2026-12-14', 'a'],
      ['2026-12-15', 'b']
    ]);
  });
});

describe('registrationChanges', () => {
  const s = (studentId: number) => ({ studentId, email: `s${studentId}@example.com`, fullName: `Student ${studentId}` });

  it('registers newly enrolled students and cancels tickets of students who left', () => {
    const { toRegister, toCancel } = registrationChanges([s(1), s(2), s(4)], [
      { studentId: 1, status: 'active' },
      { studentId: 3, status: 'active' },
      { studentId: 4, status: 'cancelled' }
    ]);
    expect(toRegister.map((x) => x.studentId)).toEqual([2, 4]);
    expect(toCancel).toEqual([3]);
  });

  it('changes nothing when they already match', () => {
    expect(registrationChanges([s(1)], [{ studentId: 1, status: 'active' }])).toEqual({ toRegister: [], toCancel: [] });
  });
});

describe('zoomName and validateThreshold', () => {
  it('splits full names into the first and last name Zoom requires', () => {
    expect(zoomName('Ravi Kumar Reddy')).toEqual({ first_name: 'Ravi Kumar', last_name: 'Reddy' });
    expect(zoomName('Ravi')).toEqual({ first_name: 'Ravi', last_name: '-' });
    expect(zoomName('  ')).toEqual({ first_name: 'Student', last_name: 'RMS' });
  });

  it('accepts whole percentages from 1 to 100', () => {
    expect([1, 60, 100].every(validateThreshold)).toBe(true);
    expect([0, 101, 59.5, Number.NaN].some(validateThreshold)).toBe(false);
  });
});

describe('nextHeldClass', () => {
  // Mon, Wed, Fri at 19:00 IST for 60 minutes.
  const schedule: LiveSchedule = { recurrenceDays: [1, 3, 5], startTime: '19:00', durationMinutes: 60, startsOn: '2026-12-14', endsOn: '2026-12-25' };
  const at = (iso: string) => new Date(iso);

  it('returns the class running now, then the next one once it ends', () => {
    expect(nextHeldClass(schedule, at('2026-12-14T13:45:00Z'), []).next?.start.toISOString()).toBe('2026-12-14T13:30:00.000Z');
    expect(nextHeldClass(schedule, at('2026-12-14T14:30:00Z'), []).next?.start.toISOString()).toBe('2026-12-16T13:30:00.000Z');
  });

  it('skips cancelled dates and reports the first one skipped', () => {
    const r = nextHeldClass(schedule, at('2026-12-15T06:00:00Z'), ['2026-12-16', '2026-12-18']);
    expect(r.skippedCancelled).toBe('2026-12-16');
    expect(r.next?.start.toISOString()).toBe('2026-12-21T13:30:00.000Z');
  });

  it('has no next class when every remaining date is cancelled or the window is over', () => {
    expect(nextHeldClass(schedule, at('2026-12-24T06:00:00Z'), ['2026-12-25']).next).toBeNull();
    expect(nextHeldClass(schedule, at('2026-12-26T06:00:00Z'), [])).toEqual({ next: null, skippedCancelled: null });
  });
});

describe('pickJoinTicket', () => {
  const ticket = (first: string, last: string, extra: Partial<{ seriesStatus: string; ticketStatus: string; joinUrl: string | null }> = {}) => ({
    seriesFirstDate: first,
    seriesLastDate: last,
    seriesStatus: 'active',
    ticketStatus: 'active',
    joinUrl: `https://zoom.us/w/12345678901?tk=${first}`,
    ...extra
  });

  it('uses the series running now, and the next one after it has finished', () => {
    const tickets = [ticket('2027-03-01', '2027-05-31'), ticket('2026-12-14', '2027-02-27')];
    expect(pickJoinTicket(tickets, '2027-01-10')).toContain('2026-12-14');
    expect(pickJoinTicket(tickets, '2027-02-28')).toContain('2027-03-01');
  });

  it('ignores cancelled tickets, deleted series and missing links', () => {
    expect(pickJoinTicket([ticket('2026-12-14', '2027-02-27', { ticketStatus: 'cancelled' })], '2027-01-10')).toBeNull();
    expect(pickJoinTicket([ticket('2026-12-14', '2027-02-27', { seriesStatus: 'deleted' })], '2027-01-10')).toBeNull();
    expect(pickJoinTicket([ticket('2026-12-14', '2027-02-27', { joinUrl: null })], '2027-01-10')).toBeNull();
    expect(pickJoinTicket([], '2027-01-10')).toBeNull();
  });
});
