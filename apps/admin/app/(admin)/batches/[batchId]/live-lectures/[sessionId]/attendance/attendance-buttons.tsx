'use client';

import { useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { exportAttendanceCsvAction, refetchClassAttendanceAction } from './actions';

export function RefetchClassButton({ batchId, sessionId, occurrenceId, label = 'Fetch from Zoom' }: { batchId: string; sessionId: string; occurrenceId: string; label?: string }) {
  const [pending, setPending] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={pending}
      onClick={async () => {
        setPending(true);
        const res = await refetchClassAttendanceAction(batchId, sessionId, occurrenceId);
        setPending(false);
        if (res.success) toast.success(res.message ?? 'Done.');
        else toast.error(res.error);
      }}
    >
      <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${pending ? 'animate-spin' : ''}`} aria-hidden="true" />
      {pending ? 'Fetching…' : label}
    </Button>
  );
}

export function ExportAttendanceButton({ batchId, sessionId, disabled }: { batchId: string; sessionId: string; disabled?: boolean }) {
  const [pending, setPending] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={disabled || pending}
      onClick={async () => {
        setPending(true);
        try {
          const res = await exportAttendanceCsvAction(batchId, sessionId);
          if (!res.success || !res.data) {
            toast.error(res.success ? 'Nothing to export.' : res.error);
            return;
          }
          const url = URL.createObjectURL(new Blob([res.data.csvContent], { type: 'text/csv;charset=utf-8;' }));
          const link = document.createElement('a');
          link.href = url;
          link.setAttribute('download', res.data.filename);
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          URL.revokeObjectURL(url);
          toast.success(`Exported ${res.data.rowCount} ${res.data.rowCount === 1 ? 'row' : 'rows'}.`);
        } finally {
          setPending(false);
        }
      }}
    >
      <Download className="mr-1.5 h-4 w-4" aria-hidden="true" />
      {pending ? 'Exporting…' : 'Export CSV'}
    </Button>
  );
}
