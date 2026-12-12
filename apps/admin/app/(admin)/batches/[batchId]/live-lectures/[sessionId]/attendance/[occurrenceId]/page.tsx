import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { requireAdminSession } from '@/lib/authz';
import { getBatchById, getBatchLiveSession, getClassAttendance, listUnmatchedParticipants } from '@/lib/db/queries';
import { getZoomClient } from '@/lib/zoom/client';
import { formatClassDate, formatIstClock } from '@/lib/live/format';
import { PageHeader } from '@/components/ui/page-header';
import { RefetchClassButton } from '../attendance-buttons';
import { ClassAttendanceTable } from './class-attendance-table';
import { UnmatchedParticipants } from './unmatched-participants';

export const metadata = { title: 'Class attendance | Academy Control Plane' };
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ClassAttendancePage(props: { params: Promise<{ batchId: string; sessionId: string; occurrenceId: string }> }) {
  await requireAdminSession();
  const { batchId, sessionId, occurrenceId } = await props.params;
  if (![batchId, sessionId, occurrenceId].every((id) => UUID.test(id))) notFound();
  const [batch, session, attendance, unmatched] = await Promise.all([
    getBatchById(batchId),
    getBatchLiveSession(batchId, sessionId),
    getClassAttendance(batchId, sessionId, occurrenceId),
    listUnmatchedParticipants(batchId, sessionId, occurrenceId)
  ]);
  if (!batch || !session || session.deliveryMode !== 'zoom_managed' || !attendance) notFound();

  const threshold = attendance.thresholdPercent ?? session.attendanceThresholdPercent;
  const present = attendance.rows.filter((r) => r.status === 'present').length;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        leading={
          <Link
            href={`/batches/${batchId}/live-lectures/${sessionId}/attendance`}
            className="inline-flex w-fit items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            All classes
          </Link>
        }
        eyebrow={`${batch.name} · ${session.title}`}
        title={formatClassDate(attendance.classDate)}
        description={`${present} of ${attendance.rows.length} present. Present means at least ${threshold}% of the ${session.durationMinutes}-minute class (${Math.ceil((threshold * session.durationMinutes) / 100)} minutes). Times are in IST.`}
        actions={getZoomClient() ? <RefetchClassButton batchId={batchId} sessionId={sessionId} occurrenceId={occurrenceId} label="Fetch again" /> : null}
      />
      <ClassAttendanceTable
        batchId={batchId}
        sessionId={sessionId}
        occurrenceId={occurrenceId}
        rows={attendance.rows.map((r) => ({
          studentId: r.studentId,
          fullName: r.fullName,
          email: r.email,
          rollNumber: r.rollNumber,
          minutesAttended: r.minutesAttended,
          joined: formatIstClock(r.firstJoinAt),
          left: formatIstClock(r.lastLeaveAt),
          status: r.status,
          source: r.source,
          overrideReason: r.overrideReason
        }))}
      />
      <UnmatchedParticipants
        batchId={batchId}
        sessionId={sessionId}
        occurrenceId={occurrenceId}
        durationMinutes={session.durationMinutes}
        people={unmatched.map((u) => ({
          id: u.id,
          displayName: u.displayName,
          email: u.email,
          minutes: u.minutes,
          joined: formatIstClock(u.firstJoinAt),
          left: formatIstClock(u.lastLeaveAt),
          source: u.source,
          status: u.status,
          assignedStudentName: u.assignedStudentName
        }))}
        students={attendance.rows.map((r) => ({
          studentId: r.studentId,
          fullName: r.fullName,
          rollNumber: r.rollNumber,
          minutesAttended: r.minutesAttended
        }))}
      />
    </div>
  );
}
