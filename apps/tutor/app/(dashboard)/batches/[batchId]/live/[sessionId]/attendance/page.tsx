import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, ClipboardCheck } from 'lucide-react';
import { db } from '@rms/db';
import { describeSchedule, istDateOf } from '@rms/academic/live-sessions';
import { attendancePercent, classHasEnded, classStateLabel, formatClassDate } from '@rms/academic/live-attendance';
import { getTutorAttendanceSession, getTutorSessionAttendance } from '@rms/academic/tutor/attendance';
import { requireTutorBatch } from '@/lib/db/tutor-context';
import { EmptyState } from '@/components/ui/empty-state';

export const metadata = { title: 'Live attendance — RMS Tutor Portal' };

/** Attendance of one Zoom-managed session: classes so far and each student's attendance % (plan §7). */
export default async function TutorSessionAttendancePage({ params }: { params: Promise<{ batchId: string; sessionId: string }> }) {
  const { batchId, sessionId } = await params;
  const tutor = await requireTutorBatch(batchId);
  const session = await getTutorAttendanceSession(db, tutor.scope, batchId, sessionId);
  if (!session) notFound();
  const now = new Date();
  const { classes, students } = await getTutorSessionAttendance(db, tutor.scope, batchId, sessionId, istDateOf(now));
  const base = `/batches/${batchId}/live/${sessionId}/attendance`;
  const count = (statuses: readonly string[], status: string) => statuses.filter((s) => s === status).length;

  return (
    <section aria-labelledby="attendance-heading" className="space-y-6">
      <div className="space-y-1">
        <Link href={`/batches/${batchId}/live`} className="inline-flex min-h-[44px] items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Live classes
        </Link>
        <h2 id="attendance-heading" className="text-xl font-semibold">Attendance: {session.title}</h2>
        <p className="text-sm text-muted-foreground">
          {describeSchedule(session)}. Present at {session.attendanceThresholdPercent}% of the class or more. Attendance comes from Zoom
          after each class; you can correct a student with a reason.
        </p>
      </div>

      <div className="space-y-2">
        <h3 className="text-lg font-semibold">Classes</h3>
        {classes.length === 0 ? (
          <p className="text-sm text-muted-foreground">No classes have taken place yet.</p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {[...classes].reverse().map((c) => {
              const label = classStateLabel(c.status, classHasEnded(c.classDate, session.startTime, session.durationMinutes, now));
              const inner = (
                <>
                  <span className="font-medium">{formatClassDate(c.classDate)}</span>
                  <span className="text-sm text-muted-foreground">
                    {c.status === 'held' ? `${c.present} present · ${c.absent} absent · ${c.excused} excused` : label}
                  </span>
                </>
              );
              return (
                <li key={c.occurrenceId}>
                  {c.status === 'held' ? (
                    <Link
                      href={`${base}/${c.occurrenceId}`}
                      className="flex min-h-[44px] flex-wrap items-center justify-between gap-2 px-4 py-2 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {inner}
                    </Link>
                  ) : (
                    <div className="flex min-h-[44px] flex-wrap items-center justify-between gap-2 px-4 py-2">{inner}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="space-y-2">
        <h3 className="text-lg font-semibold">Students</h3>
        <p className="text-sm text-muted-foreground">
          Attendance % = present ÷ (classes held while enrolled − excused).
        </p>
        {students.length === 0 ? (
          <EmptyState icon={ClipboardCheck} title="No attendance yet" description="Attendance appears here after the first class has been fetched from Zoom." />
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border" role="region" aria-label="Student attendance" tabIndex={0}>
            <table className="w-full text-left text-sm">
              <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">Student</th>
                  <th scope="col" className="px-4 py-3 font-medium">Roll number</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">Present</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">Absent</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">Excused</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">Attendance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {students.map((s) => {
                  const pct = attendancePercent(s.statuses);
                  return (
                    <tr key={s.studentId}>
                      <td className="px-4 py-3 font-medium">{s.fullName}</td>
                      <td className="px-4 py-3 text-muted-foreground">{s.rollNumber ?? '—'}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{count(s.statuses, 'present')}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{count(s.statuses, 'absent')}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{count(s.statuses, 'excused')}</td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums">{pct === null ? '—' : `${pct}%`}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
