import Link from 'next/link';
import { ArrowLeft, ClipboardCheck } from 'lucide-react';
import { formatClassDate } from '@rms/academic/live-attendance';
import { istDateOf } from '@rms/academic/live-sessions';
import { requireStudentEntitlement, assertBatchEntitlement } from '@/lib/db/queries/entitlements';
import { getStudentAttendance } from '@/lib/db/queries/live-attendance';
import { CLASS_STATE_LABELS, type StudentClassAttendance, type StudentClassState } from '@/lib/live/student-attendance';
import { formatTimeRange } from '@/lib/live/calendar';
import { EmptyEnrollmentView } from '@/components/shell/empty-enrollment';
import { WorkspaceSubnav } from '@/components/batch-workspace/workspace-subnav';
import { EmptyState } from '@/components/ui/empty-state';
import { Stat } from '@/components/ui/stat-card';
import { Badge, type BadgeProps } from '@/components/ui/badge';

export const metadata = {
  title: 'Attendance — RMS Student Portal',
  description: 'Your attendance in this batch’s live classes, class by class.'
};

interface BatchAttendancePageProps {
  params: Promise<{ batchId: string }>;
}

const STATE_BADGE: Record<StudentClassState, BadgeProps['variant']> = {
  present: 'success',
  absent: 'destructive',
  excused: 'info',
  recording: 'outline',
  cancelled: 'secondary',
  not_held: 'secondary'
};

function percentLabel(percent: number | null): string {
  return percent === null ? '–' : `${percent}%`;
}

function toMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

function timeInClass(c: StudentClassAttendance): string {
  if (c.minutesAttended !== null) return `${c.minutesAttended} of ${c.durationMinutes} min`;
  if (c.state === 'recording') return 'Attendance appears shortly after class';
  return '';
}

export default async function BatchAttendancePage({ params }: BatchAttendancePageProps) {
  const context = await requireStudentEntitlement();

  if (!context.hasActiveEntitlement || !context.student) {
    return <EmptyEnrollmentView context={context} />;
  }

  const { batchId } = await params;
  const now = new Date();
  // The entitlement check runs alongside the read; its notFound() rejects the whole Promise.all, so nothing is shown
  // to a student outside this batch.
  const [entitlement, attendance] = await Promise.all([
    assertBatchEntitlement(context.student.id, batchId),
    getStudentAttendance(context.student.id, batchId, now, istDateOf(now))
  ]);
  const { overall, sessions, classes } = attendance;
  const thresholds = [...new Set(sessions.map((s) => s.thresholdPercent))];

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <Link
          href={`/batches/${batchId}`}
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          {entitlement.batchName}
        </Link>
        <h1 className="text-balance font-display text-[1.75rem] font-semibold leading-tight tracking-tight text-foreground md:text-[2rem]">
          Attendance
        </h1>
        <p className="text-sm text-muted-foreground">
          {entitlement.programName} · Your attendance in live classes held on Zoom. Times are in IST.
        </p>
      </header>

      <WorkspaceSubnav batchId={batchId} activeTab="attendance" />

      {classes.length === 0 ? (
        <EmptyState
          icon={ClipboardCheck}
          title="No attendance yet"
          description="Attendance is recorded automatically for live classes you join through the portal. It shows here shortly after each class ends."
        />
      ) : (
        <div className="space-y-6">
          <section aria-label="Summary" className="rounded-lg border border-border bg-card p-4">
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <Stat
                label="Attendance"
                value={percentLabel(overall.percent)}
                hint={`${overall.present} of ${overall.present + overall.absent} classes`}
              />
              <Stat label="Present" value={overall.present} />
              <Stat label="Absent" value={overall.absent} />
              <Stat label="Excused" value={overall.excused} hint="Not counted" />
            </div>
            <p className="mt-4 border-t border-border pt-3 text-xs leading-relaxed text-muted-foreground">
              {thresholds.length === 1
                ? `You’re marked present when you stay for at least ${thresholds[0]}% of a class.`
                : 'You’re marked present when you stay for the part of each class shown below.'}{' '}
              Time before the class starts or after it ends doesn’t count, and joining on two devices counts once. If
              something looks wrong, contact your tutor.
            </p>
          </section>

          {sessions.length > 1 && (
            <section aria-labelledby="by-session" className="space-y-2">
              <h2 id="by-session" className="text-[15px] font-semibold text-foreground">
                By live session
              </h2>
              <ul className="divide-y divide-border rounded-lg border border-border bg-card">
                {sessions.map((s) => (
                  <li key={s.sessionId} className="flex items-center justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground">{s.title}</p>
                      <p className="text-xs text-muted-foreground">
                        {s.present} of {s.present + s.absent} classes{s.excused ? ` · ${s.excused} excused` : ''} · present at {s.thresholdPercent}%
                      </p>
                    </div>
                    <p className="tabular shrink-0 font-display text-lg font-semibold text-foreground">{percentLabel(s.percent)}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section aria-labelledby="by-class" className="space-y-2">
            <h2 id="by-class" className="text-[15px] font-semibold text-foreground">
              Class by class
            </h2>
            <ul className="divide-y divide-border rounded-lg border border-border bg-card">
              {classes.map((c) => {
                const start = toMinutes(c.startTime);
                const detail = timeInClass(c);
                return (
                  <li key={c.occurrenceId} className="flex flex-col gap-1.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-foreground">{formatClassDate(c.classDate)}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {c.sessionTitle} · {formatTimeRange(start, start + c.durationMinutes)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-3 sm:flex-row-reverse">
                      <Badge variant={STATE_BADGE[c.state]}>{CLASS_STATE_LABELS[c.state]}</Badge>
                      {detail && (
                        <p className="tabular text-xs text-muted-foreground">
                          {detail}
                          {c.minutesAttended !== null && c.state !== 'excused' ? ` · needed ${c.minutesNeeded}` : ''}
                        </p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      )}
    </div>
  );
}
