'use client';

import { useState } from 'react';
import Link from 'next/link';
import { PlusCircle, Video, Pencil, Trash2, Eye, EyeOff, RefreshCw, CalendarX, ClipboardCheck } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog';
import { EmptyState } from '@/components/admin/empty-state';
import {
  WEEKDAY_LABELS,
  MIN_DURATION_MINUTES,
  MAX_DURATION_MINUTES,
  describeSchedule,
  formatIstDateTime,
  maskMeetingUrl,
  nextOccurrence,
  hasEnded
} from '@rms/academic/live-sessions';
import { DEFAULT_ATTENDANCE_THRESHOLD } from '@rms/academic/live-zoom';
import {
  createLiveSessionAction,
  updateLiveSessionAction,
  setLiveSessionPublishedAction,
  deleteLiveSessionAction,
  syncZoomSessionAction,
  cancelZoomClassAction
} from './actions';

export interface ZoomStatusView {
  seriesCount: number;
  scheduledClasses: number;
  cancelledDates: string[];
  nextClassDates: string[];
  registeredStudents: number;
}

export interface LiveSessionRow {
  id: string;
  title: string;
  description: string | null;
  meetingUrl: string | null;
  deliveryMode: 'manual_link' | 'zoom_managed';
  zoomHostUser: string | null;
  attendanceThresholdPercent: number;
  zoomSyncError: string | null;
  zoomSyncedAt: string | null;
  zoomStatus: ZoomStatusView | null;
  joiningInstructions: string | null;
  recurrenceDays: number[];
  startTime: string;
  durationMinutes: number;
  startsOn: string | null;
  endsOn: string | null;
  isPublished: boolean;
}

const DAYS = [1, 2, 3, 4, 5, 6, 7];

interface FormState {
  title: string;
  description: string;
  deliveryMode: 'manual_link' | 'zoom_managed';
  meetingUrl: string;
  zoomHostUser: string;
  attendanceThresholdPercent: string;
  joiningInstructions: string;
  recurrenceDays: number[];
  startTime: string;
  durationMinutes: string;
  startsOn: string;
  endsOn: string;
  isPublished: boolean;
}

const EMPTY_FORM: FormState = {
  title: '',
  description: '',
  deliveryMode: 'manual_link',
  meetingUrl: '',
  zoomHostUser: '',
  attendanceThresholdPercent: String(DEFAULT_ATTENDANCE_THRESHOLD),
  joiningInstructions: '',
  recurrenceDays: [],
  startTime: '19:00',
  durationMinutes: '60',
  startsOn: '',
  endsOn: '',
  isPublished: false
};

function toForm(s: LiveSessionRow): FormState {
  return {
    title: s.title,
    description: s.description ?? '',
    deliveryMode: s.deliveryMode,
    meetingUrl: s.meetingUrl ?? '',
    zoomHostUser: s.zoomHostUser ?? '',
    attendanceThresholdPercent: String(s.attendanceThresholdPercent),
    joiningInstructions: s.joiningInstructions ?? '',
    recurrenceDays: s.recurrenceDays,
    startTime: s.startTime,
    durationMinutes: String(s.durationMinutes),
    startsOn: s.startsOn ?? '',
    endsOn: s.endsOn ?? '',
    isPublished: s.isPublished
  };
}

/** Short codes stored in zoom_sync_error, in plain words. */
const SYNC_ERROR_TEXT: Record<string, string> = {
  zoom_auth_failed: 'Zoom refused the RMS credentials.',
  zoom_rate_limited: 'Zoom asked us to slow down; the next automatic run continues.',
  zoom_unavailable: 'Zoom was not responding.',
  zoom_not_found: 'Zoom could not find the meeting or host.',
  zoom_bad_request: 'Zoom rejected a request.',
  registration_failed: 'Zoom rejected some students (usually an invalid email).'
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** e.g. "Mon, 14 Dec" for an IST class date; built by hand so server and browser render the same text. */
function formatDate(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  return `${WEEKDAY_LABELS[d.getUTCDay() === 0 ? 7 : d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

function FieldError({ id, errors }: { id: string; errors?: string[] }) {
  if (!errors?.length) return null;
  return (
    <p id={id} className="text-xs text-destructive">
      {errors[0]}
    </p>
  );
}

export function LiveLecturesClient({
  batchId,
  batchName,
  sessions,
  nowIso,
  zoomConfigured
}: {
  batchId: string;
  batchName: string;
  sessions: LiveSessionRow[];
  /** Server render time, so "Next:" is the same on the server and in the browser. */
  nowIso: string;
  /** Whether the admin Worker has Zoom credentials (Zoom-managed sessions need them). */
  zoomConfigured: boolean;
}) {
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<LiveSessionRow | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[] | undefined>>({});
  const [saving, setSaving] = useState(false);
  const [applyToPast, setApplyToPast] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<LiveSessionRow | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<LiveSessionRow | null>(null);
  const [cancelDate, setCancelDate] = useState('');
  const now = new Date(nowIso);
  const scheduleLocked = editing !== null && form.deliveryMode === 'zoom_managed';
  const thresholdChanged = scheduleLocked && editing !== null && form.attendanceThresholdPercent.trim() !== String(editing.attendanceThresholdPercent);

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setFieldErrors({});
    setFormOpen(true);
  };

  const openEdit = (s: LiveSessionRow) => {
    setEditing(s);
    setForm(toForm(s));
    setFieldErrors({});
    setApplyToPast(false);
    setFormOpen(true);
  };

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));

  const toggleDay = (day: number) =>
    setForm((f) => ({
      ...f,
      recurrenceDays: f.recurrenceDays.includes(day) ? f.recurrenceDays.filter((d) => d !== day) : [...f.recurrenceDays, day]
    }));

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSaving(true);
    const input = {
      ...form,
      meetingUrl: form.deliveryMode === 'manual_link' ? form.meetingUrl : null,
      zoomHostUser: form.deliveryMode === 'zoom_managed' ? form.zoomHostUser : null,
      durationMinutes: form.durationMinutes.trim() === '' ? Number.NaN : Number(form.durationMinutes),
      attendanceThresholdPercent:
        form.attendanceThresholdPercent.trim() === '' ? Number.NaN : Number(form.attendanceThresholdPercent)
    };
    const res = editing
      ? await updateLiveSessionAction(batchId, editing.id, input, { applyThresholdToPast: thresholdChanged && applyToPast })
      : await createLiveSessionAction(batchId, input);
    setSaving(false);
    if (res.success) {
      toast.success(editing ? 'Live session updated' : 'Live session created', res.message ? { description: res.message } : undefined);
      setFormOpen(false);
    } else {
      setFieldErrors(res.fieldErrors ?? {});
      toast.error(res.error);
    }
  };

  const togglePublished = async (s: LiveSessionRow) => {
    setBusyId(s.id);
    const res = await setLiveSessionPublishedAction(batchId, s.id, !s.isPublished);
    setBusyId(null);
    if (res.success) toast.success(s.isPublished ? 'Hidden from students and tutors' : 'Published to students and tutors');
    else toast.error(res.error);
  };

  const syncNow = async (s: LiveSessionRow) => {
    setBusyId(s.id);
    const res = await syncZoomSessionAction(batchId, s.id);
    setBusyId(null);
    if (res.success) toast.success('Synced with Zoom', res.message ? { description: res.message } : undefined);
    else toast.error(res.error);
  };

  const confirmCancelClass = async () => {
    if (!cancelTarget || !cancelDate) return;
    setBusyId(cancelTarget.id);
    const res = await cancelZoomClassAction(batchId, cancelTarget.id, cancelDate);
    setBusyId(null);
    if (res.success) {
      toast.success(`Class on ${formatDate(cancelDate)} cancelled`);
      setCancelTarget(null);
      setCancelDate('');
    } else {
      toast.error(res.error);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setBusyId(deleteTarget.id);
    const res = await deleteLiveSessionAction(batchId, deleteTarget.id);
    setBusyId(null);
    if (res.success) {
      toast.success('Live session deleted');
      setDeleteTarget(null);
    } else {
      toast.error(res.error);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Times are in IST. Zoom-managed sessions can cancel single classes; other sessions change by editing their days or dates.
        </p>
        <Button size="sm" className="h-9 gap-1.5" onClick={openCreate}>
          <PlusCircle className="h-4 w-4" aria-hidden="true" />
          New Live Session
        </Button>
      </div>

      {sessions.length === 0 ? (
        <EmptyState
          icon={Video}
          title="No live sessions yet"
          description="Add a weekly Zoom session for this batch. It stays hidden from students until you publish it."
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {sessions.map((s) => {
            const next = nextOccurrence(s, now);
            const ended = hasEnded(s, now);
            return (
              <li key={s.id} className="flex flex-col gap-3 rounded-lg border bg-background p-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold">{s.title}</h3>
                    <Badge variant={s.isPublished ? 'default' : 'outline'}>{s.isPublished ? 'Published' : 'Draft'}</Badge>
                    {ended && <Badge variant="secondary">Ended</Badge>}
                  </div>
                  <p className="text-sm">{describeSchedule(s)}</p>
                  <p className="text-xs text-muted-foreground">
                    {next ? `Next: ${formatIstDateTime(next.start)}` : ended ? `Schedule ended ${s.endsOn}` : 'No upcoming session'}
                    {s.startsOn && s.startsOn !== s.endsOn ? ` · from ${s.startsOn}` : ''}
                    {s.endsOn && s.startsOn !== s.endsOn ? ` · until ${s.endsOn}` : ''}
                  </p>
                  {s.deliveryMode === 'manual_link' && s.meetingUrl ? (
                    <p className="font-mono text-xs text-muted-foreground">{maskMeetingUrl(s.meetingUrl)}</p>
                  ) : (
                    <div className="space-y-1 text-xs text-muted-foreground">
                      {/* div, not p: Badge renders a div, which may not sit inside a p (hydration error). */}
                      <div>
                        <Badge variant="secondary" className="mr-1.5">Zoom-managed</Badge>
                        Host {s.zoomHostUser} · present at {s.attendanceThresholdPercent}% of the class
                      </div>
                      {s.zoomStatus && (
                        <p>
                          {s.zoomStatus.registeredStudents} {s.zoomStatus.registeredStudents === 1 ? 'student' : 'students'} registered ·{' '}
                          {s.zoomStatus.scheduledClasses} upcoming {s.zoomStatus.scheduledClasses === 1 ? 'class' : 'classes'} set up in Zoom
                          {s.zoomStatus.cancelledDates.length > 0 && ` · cancelled: ${s.zoomStatus.cancelledDates.map(formatDate).join(', ')}`}
                        </p>
                      )}
                      {s.zoomSyncError && (
                        <p className="text-destructive">
                          Last Zoom sync had a problem: {SYNC_ERROR_TEXT[s.zoomSyncError] ?? 'Syncing with Zoom failed.'}
                        </p>
                      )}
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 flex-wrap gap-1">
                  {s.deliveryMode === 'zoom_managed' && (
                    <>
                      <Link
                        href={`/batches/${batchId}/live-lectures/${s.id}/attendance`}
                        className="inline-flex h-8 items-center gap-1 rounded-md border px-3 text-xs font-medium hover:bg-accent"
                      >
                        <ClipboardCheck className="h-3 w-3" aria-hidden="true" />
                        Attendance
                      </Link>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 gap-1 text-xs"
                        disabled={busyId === s.id || !zoomConfigured}
                        onClick={() => syncNow(s)}
                      >
                        <RefreshCw className="h-3 w-3" aria-hidden="true" />
                        Sync with Zoom
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 gap-1 text-xs"
                        disabled={busyId === s.id || !zoomConfigured || !s.zoomStatus?.nextClassDates.length}
                        onClick={() => {
                          setCancelTarget(s);
                          setCancelDate(s.zoomStatus?.nextClassDates[0] ?? '');
                        }}
                      >
                        <CalendarX className="h-3 w-3" aria-hidden="true" />
                        Cancel a class
                      </Button>
                    </>
                  )}
                  <Button size="sm" variant="outline" className="h-8 gap-1 text-xs" onClick={() => openEdit(s)}>
                    <Pencil className="h-3 w-3" aria-hidden="true" />
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 gap-1 text-xs"
                    disabled={busyId === s.id}
                    onClick={() => togglePublished(s)}
                  >
                    {s.isPublished ? <EyeOff className="h-3 w-3" aria-hidden="true" /> : <Eye className="h-3 w-3" aria-hidden="true" />}
                    {s.isPublished ? 'Unpublish' : 'Publish'}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-8 gap-1 text-xs text-destructive"
                    onClick={() => setDeleteTarget(s)}
                    aria-label={`Delete ${s.title}`}
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                    Delete
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[560px]">
          <form onSubmit={handleSubmit} noValidate>
            <DialogHeader>
              <DialogTitle>{editing ? 'Edit Live Session' : 'New Live Session'}</DialogTitle>
              <DialogDescription>{batchName}. Times are in IST.</DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 py-4">
              <div className="grid gap-2">
                <label htmlFor="ls-title" className="text-sm font-medium">
                  Title *
                </label>
                <Input id="ls-title" value={form.title} onChange={(e) => set('title', e.target.value)} maxLength={200} aria-describedby="ls-title-error" />
                <FieldError id="ls-title-error" errors={fieldErrors.title} />
              </div>

              <fieldset className="grid gap-2">
                <legend className="text-sm font-medium">How students join *</legend>
                {editing ? (
                  <p className="text-sm text-muted-foreground">
                    {form.deliveryMode === 'zoom_managed'
                      ? 'Zoom-managed: RMS created the Zoom meeting and registers every student.'
                      : 'Pasted Zoom link.'}{' '}
                    This cannot be changed.
                  </p>
                ) : (
                  <div className="grid gap-2">
                    <label className="flex items-start gap-2 rounded-md border p-2.5 text-sm">
                      <input
                        type="radio"
                        name="ls-delivery"
                        className="mt-0.5"
                        checked={form.deliveryMode === 'manual_link'}
                        onChange={() => set('deliveryMode', 'manual_link')}
                      />
                      <span>
                        Paste a Zoom link
                        <span className="block text-xs text-muted-foreground">Everyone uses the same link. Attendance is not recorded.</span>
                      </span>
                    </label>
                    <label className={`flex items-start gap-2 rounded-md border p-2.5 text-sm ${zoomConfigured ? '' : 'opacity-60'}`}>
                      <input
                        type="radio"
                        name="ls-delivery"
                        className="mt-0.5"
                        disabled={!zoomConfigured}
                        checked={form.deliveryMode === 'zoom_managed'}
                        onChange={() => set('deliveryMode', 'zoom_managed')}
                      />
                      <span>
                        Let RMS manage the Zoom meeting (records attendance)
                        <span className="block text-xs text-muted-foreground">
                          {zoomConfigured
                            ? 'RMS creates the Zoom meeting with registration and gives every enrolled student a personal ticket.'
                            : 'Not available yet: Zoom is not connected to the admin portal.'}
                        </span>
                      </span>
                    </label>
                  </div>
                )}
              </fieldset>

              {form.deliveryMode === 'manual_link' ? (
                <div className="grid gap-2">
                  <label htmlFor="ls-url" className="text-sm font-medium">
                    Zoom meeting link *
                  </label>
                  <Input
                    id="ls-url"
                    type="url"
                    placeholder="https://zoom.us/j/1234567890?pwd=…"
                    value={form.meetingUrl}
                    onChange={(e) => set('meetingUrl', e.target.value)}
                    aria-describedby="ls-url-hint ls-url-error"
                  />
                  <p id="ls-url-hint" className="text-xs text-muted-foreground">
                    The join link students and tutors use. Tutors host through Zoom&apos;s alternative-host setting; host links are not stored.
                  </p>
                  <FieldError id="ls-url-error" errors={fieldErrors.meetingUrl} />
                </div>
              ) : (
                <div className="grid grid-cols-[1fr_auto] gap-4">
                  <div className="grid gap-2">
                    <label htmlFor="ls-host" className="text-sm font-medium">
                      Zoom host email *
                    </label>
                    <Input
                      id="ls-host"
                      type="email"
                      placeholder="tutor@rms-careers.com"
                      value={form.zoomHostUser}
                      disabled={editing !== null}
                      onChange={(e) => set('zoomHostUser', e.target.value)}
                      aria-describedby="ls-host-hint ls-host-error"
                    />
                    <p id="ls-host-hint" className="text-xs text-muted-foreground">
                      A licensed user in the RMS Zoom account. They start the class from their Zoom app.
                    </p>
                    <FieldError id="ls-host-error" errors={fieldErrors.zoomHostUser} />
                  </div>
                  <div className="grid content-start gap-2">
                    <label htmlFor="ls-threshold" className="text-sm font-medium">
                      Present at (%)
                    </label>
                    <Input
                      id="ls-threshold"
                      type="number"
                      min={1}
                      max={100}
                      className="w-24"
                      value={form.attendanceThresholdPercent}
                      onChange={(e) => set('attendanceThresholdPercent', e.target.value)}
                      aria-describedby="ls-threshold-error"
                    />
                    <FieldError id="ls-threshold-error" errors={fieldErrors.attendanceThresholdPercent} />
                  </div>
                  {thresholdChanged && (
                    <label className="col-span-2 flex items-start gap-2 text-xs text-muted-foreground">
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={applyToPast}
                        onChange={(e) => setApplyToPast(e.target.checked)}
                      />
                      <span>
                        Also apply to past classes. Without this, only classes from now on use the new %. Manual changes are kept either way.
                      </span>
                    </label>
                  )}
                </div>
              )}

              <fieldset className="grid gap-2" aria-describedby="ls-days-error">
                <legend className="text-sm font-medium">Days *</legend>
                <div className="flex flex-wrap gap-2">
                  {DAYS.map((day) => (
                    <label key={day} className="flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-sm">
                      <input type="checkbox" disabled={scheduleLocked} checked={form.recurrenceDays.includes(day)} onChange={() => toggleDay(day)} />
                      {WEEKDAY_LABELS[day]}
                    </label>
                  ))}
                </div>
                <FieldError id="ls-days-error" errors={fieldErrors.recurrenceDays} />
              </fieldset>

              <div className="grid grid-cols-2 gap-4">
                <div className="grid gap-2">
                  <label htmlFor="ls-start" className="text-sm font-medium">
                    Start time (IST) *
                  </label>
                  <Input id="ls-start" type="time" disabled={scheduleLocked} value={form.startTime} onChange={(e) => set('startTime', e.target.value)} aria-describedby="ls-start-error" />
                  <FieldError id="ls-start-error" errors={fieldErrors.startTime} />
                </div>
                <div className="grid gap-2">
                  <label htmlFor="ls-duration" className="text-sm font-medium">
                    Duration (minutes) *
                  </label>
                  <Input
                    id="ls-duration"
                    type="number"
                    min={MIN_DURATION_MINUTES}
                    max={MAX_DURATION_MINUTES}
                    disabled={scheduleLocked}
                    value={form.durationMinutes}
                    onChange={(e) => set('durationMinutes', e.target.value)}
                    aria-describedby="ls-duration-error"
                  />
                  <FieldError id="ls-duration-error" errors={fieldErrors.durationMinutes} />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="grid gap-2">
                  <label htmlFor="ls-starts-on" className="text-sm font-medium">
                    Starts on
                  </label>
                  <Input id="ls-starts-on" type="date" disabled={scheduleLocked} value={form.startsOn} onChange={(e) => set('startsOn', e.target.value)} aria-describedby="ls-starts-on-error" />
                  <FieldError id="ls-starts-on-error" errors={fieldErrors.startsOn} />
                </div>
                <div className="grid gap-2">
                  <label htmlFor="ls-ends-on" className="text-sm font-medium">
                    Ends on
                  </label>
                  <Input id="ls-ends-on" type="date" disabled={scheduleLocked} value={form.endsOn} onChange={(e) => set('endsOn', e.target.value)} aria-describedby="ls-ends-on-error" />
                  <FieldError id="ls-ends-on-error" errors={fieldErrors.endsOn} />
                </div>
              </div>
              <p className="-mt-2 text-xs text-muted-foreground">
                {scheduleLocked
                  ? 'The schedule of a Zoom-managed session is fixed. Cancel single classes from the session card, or delete the session and create a new one.'
                  : 'Leave both empty for an open-ended weekly session. For a one-off session, use the same date for both and tick that date’s weekday.'}
              </p>

              <div className="grid gap-2">
                <label htmlFor="ls-description" className="text-sm font-medium">
                  Description
                </label>
                <textarea
                  id="ls-description"
                  rows={2}
                  maxLength={2000}
                  value={form.description}
                  onChange={(e) => set('description', e.target.value)}
                  className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                />
              </div>
              <div className="grid gap-2">
                <label htmlFor="ls-instructions" className="text-sm font-medium">
                  Joining instructions
                </label>
                <textarea
                  id="ls-instructions"
                  rows={2}
                  maxLength={2000}
                  value={form.joiningInstructions}
                  onChange={(e) => set('joiningInstructions', e.target.value)}
                  className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                />
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={form.isPublished} onChange={(e) => set('isPublished', e.target.checked)} />
                Published (visible to students and assigned tutors)
              </label>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? 'Saving…' : editing ? 'Save Changes' : 'Create Session'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={cancelTarget !== null}
        onOpenChange={(open) => {
          if (!open) setCancelTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>Cancel a class</DialogTitle>
            <DialogDescription>
              {cancelTarget?.title}. The class is removed from Zoom and does not count for anyone&apos;s attendance. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 py-2">
            <label htmlFor="ls-cancel-date" className="text-sm font-medium">
              Class date
            </label>
            <select
              id="ls-cancel-date"
              value={cancelDate}
              onChange={(e) => setCancelDate(e.target.value)}
              className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"
            >
              {(cancelTarget?.zoomStatus?.nextClassDates ?? []).map((d) => (
                <option key={d} value={d}>
                  {formatDate(d)}
                </option>
              ))}
            </select>
            <p className="text-xs text-muted-foreground">The next 14 classes are listed.</p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setCancelTarget(null)}>
              Keep the class
            </Button>
            <Button type="button" variant="destructive" disabled={!cancelDate || busyId === cancelTarget?.id} onClick={confirmCancelClass}>
              {busyId === cancelTarget?.id ? 'Cancelling…' : 'Cancel this class'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title={deleteTarget ? `Delete ${deleteTarget.title}?` : ''}
        description={
          deleteTarget?.deliveryMode === 'zoom_managed'
            ? 'This also deletes its Zoom meetings and every student’s registration. To hide it temporarily, unpublish it instead.'
            : 'Students and tutors will no longer see this session. To hide it temporarily, unpublish it instead.'
        }
        confirmLabel="Delete"
        pendingLabel="Deleting…"
        variant="destructive"
        pending={busyId === deleteTarget?.id}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
