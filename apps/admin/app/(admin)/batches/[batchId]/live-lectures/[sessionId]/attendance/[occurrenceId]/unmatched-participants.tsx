'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { resolveUnmatchedAction } from '../actions';

export interface UnmatchedView {
  id: string;
  displayName: string;
  email: string | null;
  minutes: number;
  joined: string;
  left: string;
  source: string;
  status: 'pending' | 'assigned' | 'ignored';
  assignedStudentName: string | null;
}

export interface AssignableStudent {
  studentId: number;
  fullName: string;
  rollNumber: string | null;
  minutesAttended: number;
}

/**
 * People in the class's Zoom report who matched no registration (plan D-9): someone the host let in, or a student who
 * joined with another account. They never count on their own; an admin assigns each to a student or ignores them.
 */
export function UnmatchedParticipants(props: {
  batchId: string;
  sessionId: string;
  occurrenceId: string;
  durationMinutes: number;
  people: UnmatchedView[];
  students: AssignableStudent[];
}) {
  const [assigning, setAssigning] = useState<UnmatchedView | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [studentId, setStudentId] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  if (props.people.length === 0) return null;
  const pending = props.people.filter((p) => p.status === 'pending').length;

  const decide = async (person: UnmatchedView, decision: { kind: 'assign'; studentId: number } | { kind: 'ignore' } | { kind: 'restore' }) => {
    setBusyId(person.id);
    const res = await resolveUnmatchedAction(props.batchId, props.sessionId, props.occurrenceId, person.id, decision);
    setBusyId(null);
    if (!res.success) {
      toast.error(res.error);
      return false;
    }
    if (decision.kind === 'assign') {
      const student = props.students.find((s) => s.studentId === decision.studentId);
      toast.success(`${person.displayName}'s ${person.minutes} min added to ${student?.fullName ?? 'the student'} (${res.data?.status ?? 'updated'}).`);
    } else {
      toast.success(decision.kind === 'ignore' ? `${person.displayName} ignored.` : `${person.displayName} is back on the list.`);
    }
    return true;
  };

  const openAssign = (person: UnmatchedView) => {
    setAssigning(person);
    setStudentId('');
    setDialogOpen(true);
  };

  const chosen = props.students.find((s) => String(s.studentId) === studentId);
  const combined = chosen && assigning ? Math.min(props.durationMinutes, chosen.minutesAttended + assigning.minutes) : null;

  return (
    <section aria-labelledby="unmatched-heading" className="flex flex-col gap-3">
      <div>
        <h2 id="unmatched-heading" className="text-base font-semibold">
          Not matched to a student{pending > 0 ? ` (${pending} to check)` : ''}
        </h2>
        <p className="text-sm text-muted-foreground">
          These people were in the class but not through a student&apos;s own registration link, so they are not counted. If one of
          them is a student (for example, joined from another account), assign them; otherwise ignore them.
        </p>
      </div>
      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name in Zoom</TableHead>
              <TableHead className="text-right">Minutes</TableHead>
              <TableHead>Joined – left</TableHead>
              <TableHead>State</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {props.people.map((p) => (
              <TableRow key={p.id} className={p.status === 'pending' ? undefined : 'text-muted-foreground'}>
                <TableCell>
                  <span className="font-medium">{p.displayName}</span>
                  {p.email && <span className="block text-xs text-muted-foreground">{p.email}</span>}
                  <span className="block text-xs text-muted-foreground">From {p.source === 'csv' ? 'an imported CSV' : 'Zoom'}</span>
                </TableCell>
                <TableCell className="text-right tabular-nums">{p.minutes}</TableCell>
                <TableCell className="whitespace-nowrap tabular-nums">{`${p.joined} – ${p.left}`}</TableCell>
                <TableCell>
                  {p.status === 'pending' && <Badge variant="secondary">To check</Badge>}
                  {p.status === 'ignored' && <Badge variant="outline">Ignored</Badge>}
                  {p.status === 'assigned' && (
                    <>
                      <Badge variant="default">Assigned</Badge>
                      <span className="mt-1 block text-xs">to {p.assignedStudentName ?? 'a removed student'}</span>
                    </>
                  )}
                </TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end gap-2">
                    {p.status === 'pending' && (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busyId === p.id || props.students.length === 0}
                          onClick={() => openAssign(p)}
                          aria-label={`Assign ${p.displayName} to a student`}
                        >
                          Assign
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={busyId === p.id}
                          onClick={() => void decide(p, { kind: 'ignore' })}
                          aria-label={`Ignore ${p.displayName}`}
                        >
                          Ignore
                        </Button>
                      </>
                    )}
                    {p.status === 'ignored' && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={busyId === p.id}
                        onClick={() => void decide(p, { kind: 'restore' })}
                        aria-label={`Put ${p.displayName} back on the list`}
                      >
                        Undo
                      </Button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Assign to a student</DialogTitle>
            <DialogDescription>
              {assigning?.displayName} was in the class for {assigning?.minutes} minutes. Their minutes are added to the student you
              choose, and the student&apos;s status is worked out again. This can&apos;t be undone here; change the student&apos;s status
              afterwards if needed.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="unmatched-student">Student</Label>
            <select
              id="unmatched-student"
              className="h-10 rounded-md border bg-background px-3 text-sm"
              value={studentId}
              onChange={(e) => setStudentId(e.target.value)}
            >
              <option value="">Choose a student…</option>
              {props.students.map((s) => (
                <option key={s.studentId} value={s.studentId}>
                  {s.fullName}
                  {s.rollNumber ? ` (${s.rollNumber})` : ''} · {s.minutesAttended} min so far
                </option>
              ))}
            </select>
            {combined !== null && chosen && (
              <p className="text-sm text-muted-foreground" aria-live="polite">
                {chosen.fullName} will have {combined} of {props.durationMinutes} minutes.
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDialogOpen(false)} disabled={busyId !== null}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={!chosen || busyId !== null}
              onClick={async () => {
                if (!assigning || !chosen) return;
                if (await decide(assigning, { kind: 'assign', studentId: chosen.studentId })) setDialogOpen(false);
              }}
            >
              {busyId !== null ? 'Saving…' : 'Assign'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
