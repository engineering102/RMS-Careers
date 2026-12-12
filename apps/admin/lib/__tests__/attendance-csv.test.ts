import { describe, it, expect } from 'vitest';
import { attendanceCsv } from '../live/attendance-csv';

describe('attendanceCsv', () => {
  it('writes one formula-safe line per student per class', () => {
    const csv = attendanceCsv([
      { classDate: '2026-12-15', fullName: '=HYPERLINK("x")', email: 'a@b.test', rollNumber: null, minutesAttended: 50, status: 'present', source: 'zoom', overrideReason: null },
      { classDate: '2026-12-15', fullName: 'Ravi, K', email: 'r@b.test', rollNumber: '21A1', minutesAttended: 20, status: 'excused', source: 'manual', overrideReason: 'Network failure' }
    ]);
    expect(csv.split('\r\n')).toEqual([
      'Class date,Student,Email,Roll number,Minutes attended,Status,Recorded by,Override reason',
      `2026-12-15,"'=HYPERLINK(""x"")",a@b.test,,50,present,Zoom,`,
      '2026-12-15,"Ravi, K",r@b.test,21A1,20,excused,Manual override,Network failure'
    ]);
  });
});
