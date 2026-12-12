import { csvCell } from '@/lib/csv/escape';
import type { AttendanceExportRow } from '@/lib/db/queries/zoom-attendance';

const HEADER = ['Class date', 'Student', 'Email', 'Roll number', 'Minutes attended', 'Status', 'Recorded by', 'Override reason'];
const SOURCE_LABEL: Record<string, string> = { zoom: 'Zoom', csv: 'CSV import', manual: 'Manual override' };

/** One line per student per class. Every cell is formula-safe (csvCell). No Zoom ids or join links. */
export function attendanceCsv(rows: readonly AttendanceExportRow[]): string {
  const line = (values: readonly unknown[]) => values.map((v) => csvCell(v, 'minimal')).join(',');
  return [
    line(HEADER),
    ...rows.map((r) =>
      line([r.classDate, r.fullName, r.email, r.rollNumber ?? '', r.minutesAttended, r.status, SOURCE_LABEL[r.source] ?? r.source, r.overrideReason ?? ''])
    )
  ].join('\r\n');
}
