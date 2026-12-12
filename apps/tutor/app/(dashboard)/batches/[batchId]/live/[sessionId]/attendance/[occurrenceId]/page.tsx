import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { db } from '@rms/db';
import { formatClassDate, formatIstClock } from '@rms/academic/live-attendance';
import { getTutorAttendanceSession, getTutorClassAttendance } from '@rms/academic/tutor/attendance';
import { requireTutorBatch } from '@/lib/db/tutor-context';
import { ClassAttendanceList } from './class-attendance-list';

export const metadata = { title: 'Class attendance — RMS Tutor Portal' };

export default async function TutorClassAttendancePage({
  params
}: {
  params: Promise<{ batchId: string; sessionId: string; occurrenceId: string }>;
}) {
  const { batchId, sessionId, occurrenceId } = await params;
  const tutor = await requireTutorBatch(batchId);
  const [session, attendance] = await Promise.all([
    getTutorAttendanceSession(db, tutor.scope, batchId, sessionId),
    getTutorClassAttendance(db, tutor.scope, batchId, sessionId, occurrenceId)
  ]);
  if (!session || !attendance) notFound();
  const threshold = attendance.thresholdPercent ?? session.attendanceThresholdPercent;
  const present = attendance.rows.filter((r) => r.status === 'present').length;

  return (
    <section aria-labelledby="class-heading" className="space-y-4">
      <div className="space-y-1">
        <Link
          href={`/batches/${batchId}/live/${sessionId}/attendance`}
          className="inline-flex min-h-[44px] items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          All classes
        </Link>
        <h2 id="class-heading" className="text-xl font-semibold">
          {session.title}: {formatClassDate(attendance.classDate)}
        </h2>
        <p className="text-sm text-muted-foreground">
          {present} of {attendance.rows.length} present. Present means at least {threshold}% of the {session.durationMinutes}-minute class (
          {Math.ceil((threshold * session.durationMinutes) / 100)} minutes). Times are in IST.
        </p>
      </div>
      <ClassAttendanceList
        batchId={batchId}
        sessionId={sessionId}
        occurrenceId={occurrenceId}
        rows={attendance.rows.map((r) => ({
          studentId: r.studentId,
          fullName: r.fullName,
          rollNumber: r.rollNumber,
          minutesAttended: r.minutesAttended,
          joined: formatIstClock(r.firstJoinAt),
          left: formatIstClock(r.lastLeaveAt),
          status: r.status,
          manual: r.source === 'manual',
          overrideReason: r.overrideReason
        }))}
      />
    </section>
  );
}
