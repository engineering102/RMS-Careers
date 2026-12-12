'use client';

import { useState } from 'react';
import { Pencil } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { overrideAttendanceAction } from '../actions';

export interface ClassRowView {
  studentId: number;
  fullName: string;
  email: string;
  rollNumber: string | null;
  minutesAttended: number;
  joined: string;
  left: string;
  status: 'present' | 'absent' | 'excused';
  source: string;
  overrideReason: string | null;
}

const STATUS_LABEL = { present: 'Present', absent: 'Absent', excused: 'Excused' } as const;
const STATUS_VARIANT = { present: 'default', absent: 'destructive', excused: 'secondary' } as const;

export function ClassAttendanceTable(props: { batchId: string; sessionId: string; occurrenceId: string; rows: ClassRowView[] }) {
  // `editing` stays set while the dialog animates out, so its text does not blank; `dialogOpen` drives visibility.
  const [editing, setEditing] = useState<ClassRowView | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [status, setStatus] = useState<ClassRowView['status']>('excused');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  const open = (row: ClassRowView) => {
    setEditing(row);
    setStatus(row.status === 'absent' ? 'excused' : row.status);
    setReason(row.overrideReason ?? '');
    setDialogOpen(true);
  };

  const save = async () => {
    if (!editing) return;
    setSaving(true);
    const res = await overrideAttendanceAction(props.batchId, props.sessionId, props.occurrenceId, { studentId: editing.studentId, status, reason });
    setSaving(false);
    if (!res.success) {
      toast.error(res.error);
      return;
    }
    toast.success(`${editing.fullName} marked ${STATUS_LABEL[status].toLowerCase()}.`);
    setDialogOpen(false);
  };

  if (props.rows.length === 0) {
    return <p className="text-sm text-muted-foreground">No student held a Zoom registration for this class.</p>;
  }

  return (
    <>
      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Student</TableHead>
              <TableHead>Roll number</TableHead>
              <TableHead className="text-right">Minutes</TableHead>
              <TableHead>Joined – left</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Override</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {props.rows.map((r) => (
              <TableRow key={r.studentId}>
                <TableCell>
                  <span className="font-medium">{r.fullName}</span>
                  <span className="block text-xs text-muted-foreground">{r.email}</span>
                </TableCell>
                <TableCell>{r.rollNumber ?? '–'}</TableCell>
                <TableCell className="text-right tabular-nums">{r.minutesAttended}</TableCell>
                <TableCell className="whitespace-nowrap tabular-nums">{r.joined === '–' ? 'Did not join' : `${r.joined} – ${r.left}`}</TableCell>
                <TableCell>
                  <Badge variant={STATUS_VARIANT[r.status]}>{STATUS_LABEL[r.status]}</Badge>
                  {r.source === 'manual' && r.overrideReason && (
                    <span className="mt-1 block max-w-xs text-xs text-muted-foreground">Set by hand: {r.overrideReason}</span>
                  )}
                </TableCell>
                <TableCell className="text-right">
                  <Button type="button" variant="ghost" size="sm" onClick={() => open(r)} aria-label={`Change attendance of ${r.fullName}`}>
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Change attendance</DialogTitle>
            <DialogDescription>
              {editing?.fullName} attended {editing?.minutesAttended} minutes. A change made here is kept when attendance is fetched from Zoom again.
            </DialogDescription>
          </DialogHeader>
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">Status</legend>
            {(['present', 'absent', 'excused'] as const).map((s) => (
              <label key={s} className="flex items-center gap-2 text-sm">
                <input type="radio" name="override-status" value={s} checked={status === s} onChange={() => setStatus(s)} />
                {STATUS_LABEL[s]}
                {s === 'excused' && <span className="text-xs text-muted-foreground">(not counted against the student)</span>}
              </label>
            ))}
          </fieldset>
          <div className="grid gap-2">
            <Label htmlFor="override-reason">Reason *</Label>
            <Textarea
              id="override-reason"
              value={reason}
              maxLength={500}
              placeholder="For example: network failure, college event"
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDialogOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="button" onClick={save} disabled={saving || reason.trim().length < 3}>
              {saving ? 'Saving…' : 'Save'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
