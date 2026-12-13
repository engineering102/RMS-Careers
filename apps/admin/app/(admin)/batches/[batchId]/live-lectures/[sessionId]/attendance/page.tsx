import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { describeSchedule, istDateOf } from '@rms/academic/live-sessions';
import { attendancePercent, classStartOf } from '@rms/academic/live-attendance';
import { requireAdminSession } from '@/lib/authz';
import {
  countPendingUnmatched,
  getBatchById,
  getBatchLiveSession,
  getSessionAttendance,
  zoomAttendanceStore,
  type ClassSummary
} from '@/lib/db/queries';
import { getZoomClient } from '@/lib/zoom/client';
import { runAttendanceSync } from '@/lib/zoom/attendance-sync';
import { zoomMessage } from '@/lib/zoom/messages';
import { formatClassDate } from '@/lib/live/format';
import { PageHeader } from '@/components/ui/page-header';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ExportAttendanceButton, ImportClassCsvButton, RefetchClassButton } from './attendance-buttons';

export const metadata = { title: 'Live attendance | Academy Control Plane' };
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Zoom calls one page view may spend fetching attendance that the scheduled job has not fetched yet. */
const ON_VIEW_BUDGET = 20;

type ClassState = { label: string; variant: 'default' | 'secondary' | 'outline' | 'destructive' };

function classState(c: ClassSummary, ended: boolean): ClassState {
  if (c.status === 'held') return { label: 'Held', variant: 'default' };
  if (c.status === 'cancelled') return { label: 'Cancelled', variant: 'outline' };
  if (c.status === 'no_data') return { label: 'Not held on Zoom', variant: 'destructive' };
  return ended ? { label: 'Waiting for Zoom', variant: 'secondary' } : { label: 'Upcoming', variant: 'outline' };
}

export default async function SessionAttendancePage(props: { params: Promise<{ batchId: string; sessionId: string }> }) {
  await requireAdminSession();
  const { batchId, sessionId } = await props.params;
  if (!UUID.test(batchId) || !UUID.test(sessionId)) notFound();
  const [batch, session] = await Promise.all([getBatchById(batchId), getBatchLiveSession(batchId, sessionId)]);
  if (!batch || !session || session.deliveryMode !== 'zoom_managed') notFound();

  const now = new Date();
  const client = getZoomClient();
  if (client) {
    // Fetch on view (plan §4): classes the scheduled job has not reached yet. Failures stay on the class rows.
    try {
      await runAttendanceSync({ client, store: zoomAttendanceStore, now, budget: { calls: ON_VIEW_BUDGET } }, sessionId);
    } catch {
      // The page still shows what is stored.
    }
  }
  const [{ classes, students }, pendingUnmatched] = await Promise.all([
    getSessionAttendance(batchId, sessionId, istDateOf(now)),
    countPendingUnmatched(sessionId)
  ]);
  const ended = (c: ClassSummary) => classStartOf(c.classDate, session.startTime).getTime() + session.durationMinutes * 60_000 <= now.getTime();
  const held = classes.filter((c) => c.status === 'held');
  const percents = students.map((s) => attendancePercent(s.statuses)).filter((p): p is number => p !== null);
  const average = percents.length ? Math.round(percents.reduce((a, b) => a + b, 0) / percents.length) : null;
  const base = `/batches/${batchId}/live-lectures/${sessionId}/attendance`;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        leading={
          <Link href={`/batches/${batchId}/live-lectures`} className="inline-flex w-fit items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Live lectures
          </Link>
        }
        eyebrow={batch.name}
        title={`Attendance: ${session.title}`}
        description={`${describeSchedule(session)}. Present at ${session.attendanceThresholdPercent}% of the class or more. Times are in IST.`}
        actions={<ExportAttendanceButton batchId={batchId} sessionId={sessionId} disabled={held.length === 0} />}
      />

      {!client && (
        <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
          Zoom is not connected, so attendance is not being fetched. Stored attendance is shown below.
        </p>
      )}

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="rounded-lg border p-3">
          <dt className="text-xs text-muted-foreground">Classes held</dt>
          <dd className="text-2xl font-semibold">{held.length}</dd>
        </div>
        <div className="rounded-lg border p-3">
          <dt className="text-xs text-muted-foreground">Students recorded</dt>
          <dd className="text-2xl font-semibold">{students.length}</dd>
        </div>
        <div className="rounded-lg border p-3">
          <dt className="text-xs text-muted-foreground">Average attendance</dt>
          <dd className="text-2xl font-semibold">{average === null ? '–' : `${average}%`}</dd>
        </div>
      </dl>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Classes</h2>
        {classes.length === 0 ? (
          <p className="text-sm text-muted-foreground">No classes have taken place yet.</p>
        ) : (
          <div className="rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Present</TableHead>
                  <TableHead className="text-right">Absent</TableHead>
                  <TableHead className="text-right">Excused</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {[...classes].reverse().map((c) => {
                  const state = classState(c, ended(c));
                  return (
                    <TableRow key={c.occurrenceId}>
                      <TableCell className="whitespace-nowrap font-medium">{formatClassDate(c.classDate)}</TableCell>
                      <TableCell>
                        <Badge variant={state.variant}>{state.label}</Badge>
                        {c.syncError && c.status === 'scheduled' && (
                          <p className="mt-1 max-w-xs text-xs text-muted-foreground">{zoomMessage(c.syncError)}</p>
                        )}
                        {(pendingUnmatched.get(c.occurrenceId) ?? 0) > 0 && (
                          <p className="mt-1 text-xs text-muted-foreground">
                            {pendingUnmatched.get(c.occurrenceId)} not matched to a student
                          </p>
                        )}
                        {c.status === 'held' && c.thresholdPercent !== null && c.thresholdPercent !== session.attendanceThresholdPercent && (
                          <p className="mt-1 text-xs text-muted-foreground">Counted at {c.thresholdPercent}%</p>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{c.status === 'held' ? c.present : '–'}</TableCell>
                      <TableCell className="text-right tabular-nums">{c.status === 'held' ? c.absent : '–'}</TableCell>
                      <TableCell className="text-right tabular-nums">{c.status === 'held' ? c.excused : '–'}</TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-2">
                          {c.status === 'held' && (
                            <Link href={`${base}/${c.occurrenceId}`} className="inline-flex h-8 items-center rounded-md px-3 text-sm font-medium text-primary hover:bg-primary/10">
                              View
                            </Link>
                          )}
                          {c.status !== 'cancelled' && ended(c) && (
                            <ImportClassCsvButton batchId={batchId} sessionId={sessionId} occurrenceId={c.occurrenceId} />
                          )}
                          {c.status !== 'cancelled' && ended(c) && client && (
                            <RefetchClassButton
                              batchId={batchId}
                              sessionId={sessionId}
                              occurrenceId={c.occurrenceId}
                              label={c.status === 'held' ? 'Fetch again' : 'Fetch from Zoom'}
                            />
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Students</h2>
        <p className="text-sm text-muted-foreground">
          Attendance % = present ÷ (classes held while enrolled − excused). Students who joined the batch later are not counted for earlier classes.
        </p>
        {students.length === 0 ? (
          <p className="text-sm text-muted-foreground">No attendance recorded yet.</p>
        ) : (
          <div className="rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Student</TableHead>
                  <TableHead>Roll number</TableHead>
                  <TableHead className="text-right">Present</TableHead>
                  <TableHead className="text-right">Absent</TableHead>
                  <TableHead className="text-right">Excused</TableHead>
                  <TableHead className="text-right">Attendance</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {students.map((s) => {
                  const pct = attendancePercent(s.statuses);
                  const count = (status: string) => s.statuses.filter((x) => x === status).length;
                  return (
                    <TableRow key={s.studentId}>
                      <TableCell>
                        <span className="font-medium">{s.fullName}</span>
                        <span className="block text-xs text-muted-foreground">{s.email}</span>
                      </TableCell>
                      <TableCell>{s.rollNumber ?? '–'}</TableCell>
                      <TableCell className="text-right tabular-nums">{count('present')}</TableCell>
                      <TableCell className="text-right tabular-nums">{count('absent')}</TableCell>
                      <TableCell className="text-right tabular-nums">{count('excused')}</TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">{pct === null ? '–' : `${pct}%`}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </section>
    </div>
  );
}
