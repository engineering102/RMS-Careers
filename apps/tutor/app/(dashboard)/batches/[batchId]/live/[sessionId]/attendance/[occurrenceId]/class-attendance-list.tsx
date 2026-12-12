'use client';

import { useState } from 'react';
import { Pencil } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { overrideAttendanceAction } from '../actions';

type Status = 'present' | 'absent' | 'excused';

export interface TutorClassRowView {
  studentId: number;
  fullName: string;
  rollNumber: string | null;
  minutesAttended: number;
  joined: string;
  left: string;
  status: Status;
  manual: boolean;
  overrideReason: string | null;
}

const LABEL: Record<Status, string> = { present: 'Present', absent: 'Absent', excused: 'Excused' };
const PILL: Record<Status, string> = {
  present: 'bg-primary/15 text-primary',
  absent: 'bg-destructive/15 text-destructive',
  excused: 'bg-muted text-muted-foreground'
};

export function ClassAttendanceList(props: { batchId: string; sessionId: string; occurrenceId: string; rows: TutorClassRowView[] }) {
  const [editing, setEditing] = useState<TutorClassRowView | null>(null);
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<Status>('excused');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const start = (row: TutorClassRowView) => {
    setEditing(row);
    setStatus(row.status === 'absent' ? 'excused' : row.status);
    setReason(row.overrideReason ?? '');
    setError(null);
    setOpen(true);
  };

  const save = async () => {
    if (!editing) return;
    setSaving(true);
    setError(null);
    const res = await overrideAttendanceAction({
      batchId: props.batchId,
      sessionId: props.sessionId,
      occurrenceId: props.occurrenceId,
      studentId: editing.studentId,
      status,
      reason
    });
    setSaving(false);
    if (!res.success) {
      setError(res.error);
      return;
    }
    setNotice(`${editing.fullName}: ${res.message}`);
    setOpen(false);
  };

  if (props.rows.length === 0) {
    return <p className="text-sm text-muted-foreground">No student held a Zoom registration for this class.</p>;
  }

  return (
    <>
      <div aria-live="polite">{notice ? <p className="rounded-md border border-border bg-muted/40 p-3 text-sm">{notice}</p> : null}</div>
      <ul className="divide-y divide-border rounded-lg border border-border">
        {props.rows.map((r) => (
          <li key={r.studentId} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0 space-y-0.5">
              <p className="font-medium">{r.fullName}</p>
              <p className="text-xs text-muted-foreground">
                {[r.rollNumber, `${r.minutesAttended} min`, r.joined === '–' ? 'did not join' : `${r.joined}–${r.left}`].filter(Boolean).join(' · ')}
              </p>
              {r.manual && r.overrideReason ? <p className="text-xs text-muted-foreground">Set by hand: {r.overrideReason}</p> : null}
            </div>
            <div className="flex items-center gap-2">
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${PILL[r.status]}`}>{LABEL[r.status]}</span>
              <Button
                type="button"
                variant="ghost"
                className="min-h-[44px] min-w-[44px]"
                onClick={() => start(r)}
                aria-label={`Change attendance of ${r.fullName}`}
              >
                <Pencil className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          </li>
        ))}
      </ul>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Change attendance</DialogTitle>
            <DialogDescription>
              {editing?.fullName} attended {editing?.minutesAttended} minutes. Your change is kept when attendance is fetched from Zoom again.
            </DialogDescription>
          </DialogHeader>
          <fieldset className="grid gap-1">
            <legend className="mb-1 text-sm font-medium">Status</legend>
            {(['present', 'absent', 'excused'] as const).map((s) => (
              <label key={s} className="flex min-h-[44px] items-center gap-2 text-sm">
                <input type="radio" name="tutor-override-status" value={s} checked={status === s} onChange={() => setStatus(s)} />
                {LABEL[s]}
                {s === 'excused' ? <span className="text-xs text-muted-foreground">(not counted against the student)</span> : null}
              </label>
            ))}
          </fieldset>
          <div className="grid gap-2">
            <Label htmlFor="tutor-override-reason">Reason *</Label>
            <Textarea
              id="tutor-override-reason"
              value={reason}
              maxLength={500}
              placeholder="For example: network failure, college event"
              onChange={(e) => setReason(e.target.value)}
              aria-describedby={error ? 'tutor-override-error' : undefined}
            />
            {error ? (
              <p id="tutor-override-error" role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" className="min-h-[44px]" onClick={() => setOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="button" className="min-h-[44px]" onClick={save} disabled={saving || reason.trim().length < 3}>
              {saving ? 'Saving…' : 'Save'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
